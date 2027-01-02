/**
 * Read-only season data loader and replay validator for the ladder runner.
 * Keeps ladder-token requests strictly separate from public replay fetches and
 * validates every API page and replay file as untrusted input.
 */
import { parseReplay, playReplay, type Replay } from '@arena/engine'
import { houseBots, snakeRoyale, type Direction, type HouseBotId, type State } from '@arena/snake-royale'
import type {
  ParticipantKind,
  SeasonMatch,
  SeasonMatchesPage,
  SeasonParticipant,
  SeasonRoundEntrant,
} from '@arena/api/types'
import type { LadderApi } from './ladder.ts'

export const DEFAULT_SEASON_PAGE_SIZE = 200
export const MAX_SEASON_PAGE_SIZE = 500
export const DEFAULT_MAX_PAGES = 1_000
export const DEFAULT_REPLAY_CONCURRENCY = 6
export const MAX_REPLAY_CONCURRENCY = 16
export const DEFAULT_MAX_REPLAY_BYTES = 2 * 1024 * 1024

const PARTICIPANT_KINDS = new Set<ParticipantKind>(['player', 'house', 'sample', 'deleted'])
const HOUSE_BOT_IDS = new Set<HouseBotId>(houseBots.map((b) => b.id))

export interface SeasonRoundData {
  id: number
  closedAt: number
  entrants: Map<number, SeasonRoundEntrant>
}

export interface SeasonDataset {
  season: SeasonMatchesPage['season']
  participants: Map<number, SeasonParticipant>
  rounds: Map<number, SeasonRoundData>
  matches: SeasonMatch[]
}

export interface LoadSeasonOptions {
  pageSize?: number
  maxPages?: number
}

export type ReplaySkipStatus = 'void' | 'unavailable' | 'incompatible' | 'invalid'

export interface SkippedReplay {
  matchId: number
  roundId: number
  status: ReplaySkipStatus
  reason: string
}

export interface ValidatedMatchReplay {
  match: SeasonMatch
  replay: Replay<Direction>
  states: State[]
}

export interface ReplayLoadResult {
  loaded: ValidatedMatchReplay[]
  skipped: SkippedReplay[]
}

export type ReplayFetch = (matchId: number) => Promise<Response>

export interface LoadReplaysOptions {
  concurrency?: number
  maxReplayBytes?: number
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isSafeInt(value: unknown, min = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Validates and normalizes the configured Arena origin. Rejects non-HTTP(S) schemes and embedded credentials. */
export function normalizeArenaOrigin(rawUrl: string): string {
  const url = new URL(rawUrl)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Arena URL must use http or https, got ${url.protocol}`)
  }
  if (url.username || url.password) {
    throw new Error('Arena URL must not contain embedded credentials')
  }
  return url.origin
}

/**
 * Builds an authenticated ladder API helper bound strictly to the configured Arena origin.
 * Uses `redirect: 'error'` so the ladder token can never be forwarded to another origin.
 */
export function createLadderApi(
  arenaUrl: string,
  token: string,
  fetchImpl: typeof fetch = fetch,
): LadderApi {
  const origin = normalizeArenaOrigin(arenaUrl)
  if (!token) throw new Error('ARENA_LADDER_TOKEN is required')
  return (path, init) => {
    if (!path.startsWith('/api/ladder/')) {
      throw new Error(`Ladder API path must start with /api/ladder/, got ${path}`)
    }
    const headers = new Headers(init?.headers)
    headers.set('Authorization', `Bearer ${token}`)
    return fetchImpl(new URL(path, origin), {
      ...init,
      redirect: 'error',
      headers,
    })
  }
}

/** Builds an unauthenticated replay fetcher bound strictly to the configured Arena origin and numeric match IDs. */
export function createPublicReplayFetcher(
  arenaUrl: string,
  fetchImpl: typeof fetch = fetch,
): ReplayFetch {
  const origin = normalizeArenaOrigin(arenaUrl)
  return (matchId) => {
    if (!isSafeInt(matchId, 0)) throw new Error(`Invalid match id: ${String(matchId)}`)
    // Intentionally sends no Authorization header and disallows redirects so replay fetches stay on origin.
    return fetchImpl(new URL(`/api/matches/${matchId}`, origin), {
      method: 'GET',
      redirect: 'error',
      headers: { Accept: 'application/json' },
    })
  }
}

/** Reads a response body while enforcing a hard byte cap during streaming to avoid unbounded allocation. */
async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; kind: 'too_large' | 'read_error'; reason: string }> {
  if (!response.body) {
    try {
      const text = await response.text()
      if (Buffer.byteLength(text, 'utf8') > maxBytes) {
        return { ok: false, kind: 'too_large', reason: `Replay exceeded ${maxBytes} bytes` }
      }
      return { ok: true, text }
    } catch (error) {
      return { ok: false, kind: 'read_error', reason: error instanceof Error ? error.message : 'Failed reading replay body' }
    }
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        return { ok: false, kind: 'too_large', reason: `Replay exceeded ${maxBytes} bytes` }
      }
      chunks.push(value)
    }
  } catch (error) {
    return { ok: false, kind: 'read_error', reason: error instanceof Error ? error.message : 'Failed reading replay stream' }
  } finally {
    reader.releaseLock()
  }

  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { ok: true, text: new TextDecoder().decode(merged) }
}

/** Runs async tasks with bounded concurrency while keeping output order deterministic. */
async function mapPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return []
  const results = new Array<R>(items.length)
  let next = 0
  const width = Math.max(1, Math.min(concurrency, items.length))
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (next < items.length) {
        const index = next++
        results[index] = await worker(items[index]!, index)
      }
    }),
  )
  return results
}

function validatePage(raw: unknown, expectedSeasonId: number, prevCursor: number): SeasonMatchesPage {
  if (!isObject(raw)) throw new Error('Season page must be an object')
  const { season, participants, rounds, matches, nextCursor } = raw

  if (!isObject(season)) throw new Error('Season metadata must be an object')
  if (!isSafeInt(season.id, 1) || season.id !== expectedSeasonId) {
    throw new Error(`Season id mismatch: expected ${expectedSeasonId}, got ${String(season.id)}`)
  }
  if (typeof season.game !== 'string' || season.game.length === 0) {
    throw new Error('Season game must be a non-empty string')
  }
  if (!isSafeInt(season.startsAt, 0) || !isSafeInt(season.endsAt, 0)) {
    throw new Error('Season timestamps must be safe integers')
  }

  if (!Array.isArray(participants)) throw new Error('participants must be an array')
  const parsedParticipants: SeasonParticipant[] = participants.map((entry, idx) => {
    if (!isObject(entry)) throw new Error(`participants[${idx}] must be an object`)
    if (!isSafeInt(entry.id, 1)) throw new Error(`participants[${idx}].id must be a positive safe integer`)
    if (typeof entry.kind !== 'string' || !PARTICIPANT_KINDS.has(entry.kind as ParticipantKind)) {
      throw new Error(`participants[${idx}].kind is invalid: ${String(entry.kind)}`)
    }
    const kind = entry.kind as ParticipantKind
    let house: string | null = null
    if (entry.house !== null) {
      if (typeof entry.house !== 'string' || entry.house.length === 0 || entry.house.length > 40) {
        throw new Error(`participants[${idx}].house is invalid: ${String(entry.house)}`)
      }
      if (season.game === snakeRoyale.id && !HOUSE_BOT_IDS.has(entry.house as HouseBotId)) {
        throw new Error(`participants[${idx}].house is invalid: ${String(entry.house)}`)
      }
      if (kind === 'deleted') throw new Error(`Deleted participant ${entry.id} must not have a house bot id`)
      house = entry.house
    }
    return { id: entry.id, kind, house }
  })

  if (!Array.isArray(rounds)) throw new Error('rounds must be an array')
  const parsedRounds: SeasonMatchesPage['rounds'] = rounds.map((entry, idx) => {
    if (!isObject(entry)) throw new Error(`rounds[${idx}] must be an object`)
    if (!isSafeInt(entry.id, 1)) throw new Error(`rounds[${idx}].id must be a positive safe integer`)
    if (!isSafeInt(entry.closedAt, 0)) throw new Error(`rounds[${idx}].closedAt must be a safe integer`)
    if (!Array.isArray(entry.entrants)) throw new Error(`rounds[${idx}].entrants must be an array`)
    const entrants: SeasonRoundEntrant[] = entry.entrants.map((e, eIdx) => {
      if (!isObject(e)) throw new Error(`rounds[${idx}].entrants[${eIdx}] must be an object`)
      if (!isSafeInt(e.id, 1)) throw new Error(`rounds[${idx}].entrants[${eIdx}].id must be a positive safe integer`)
      if (!isSafeInt(e.version, 0)) throw new Error(`rounds[${idx}].entrants[${eIdx}].version must be a safe integer`)
      if (!isFiniteNumber(e.mu)) throw new Error(`rounds[${idx}].entrants[${eIdx}].mu must be finite`)
      if (!isFiniteNumber(e.sigma) || e.sigma <= 0) {
        throw new Error(`rounds[${idx}].entrants[${eIdx}].sigma must be positive and finite`)
      }
      if (!Number.isSafeInteger(e.points)) {
        throw new Error(`rounds[${idx}].entrants[${eIdx}].points must be a safe integer`)
      }
      if (typeof e.placement !== 'boolean') {
        throw new Error(`rounds[${idx}].entrants[${eIdx}].placement must be a boolean`)
      }
      return {
        id: e.id,
        version: e.version,
        mu: e.mu,
        sigma: e.sigma,
        points: e.points as number,
        placement: e.placement,
      }
    })
    return { id: entry.id, closedAt: entry.closedAt, entrants }
  })

  if (!Array.isArray(matches)) throw new Error('matches must be an array')
  let lastId = prevCursor
  const parsedMatches: SeasonMatch[] = matches.map((entry, idx) => {
    if (!isObject(entry)) throw new Error(`matches[${idx}] must be an object`)
    if (!isSafeInt(entry.id, 0)) throw new Error(`matches[${idx}].id must be a safe integer`)
    if (entry.id <= lastId) {
      throw new Error(`matches must be strictly ordered by id (got ${entry.id} after ${lastId})`)
    }
    lastId = entry.id
    if (!isSafeInt(entry.roundId, 1)) throw new Error(`matches[${idx}].roundId must be a positive safe integer`)
    if (!isSafeInt(entry.turns, 0)) throw new Error(`matches[${idx}].turns must be a safe integer`)
    if (typeof entry.void !== 'boolean') throw new Error(`matches[${idx}].void must be a boolean`)
    if (entry.void) {
      if (entry.replayPath !== null) throw new Error(`Void match ${entry.id} must have replayPath = null`)
    } else {
      const expectedPath = `/api/matches/${entry.id}`
      if (entry.replayPath !== expectedPath) {
        throw new Error(`Match ${entry.id} has unexpected replayPath: ${String(entry.replayPath)}`)
      }
    }
    if (!Array.isArray(entry.players) || entry.players.length === 0) {
      throw new Error(`matches[${idx}].players must be a non-empty array`)
    }
    const seenUsers = new Set<number>()
    const players = entry.players.map((p, seatIdx) => {
      if (!isObject(p)) throw new Error(`matches[${idx}].players[${seatIdx}] must be an object`)
      if (p.seat !== seatIdx) {
        throw new Error(`Match ${entry.id} players must be ordered by seat (expected ${seatIdx}, got ${String(p.seat)})`)
      }
      if (!isSafeInt(p.userId, 1)) throw new Error(`Match ${entry.id} player seat ${seatIdx} has invalid userId`)
      if (seenUsers.has(p.userId)) throw new Error(`Match ${entry.id} has duplicate userId ${p.userId}`)
      seenUsers.add(p.userId)
      if (entry.void) {
        if (p.place !== null) throw new Error(`Void match ${entry.id} must have null placements`)
      } else if (!isSafeInt(p.place, 1)) {
        throw new Error(`Match ${entry.id} player seat ${seatIdx} has invalid place: ${String(p.place)}`)
      }
      if (!Number.isSafeInteger(p.rivals)) {
        throw new Error(`Match ${entry.id} player seat ${seatIdx} has invalid rivals`)
      }
      return {
        seat: p.seat as number,
        userId: p.userId,
        place: p.place as number | null,
        rivals: p.rivals as number,
      }
    })
    return {
      id: entry.id,
      roundId: entry.roundId,
      turns: entry.turns,
      void: entry.void,
      replayPath: entry.replayPath as string | null,
      players,
    }
  })

  if (nextCursor !== null) {
    if (!isSafeInt(nextCursor, 0)) throw new Error(`nextCursor must be null or a safe integer`)
    if (parsedMatches.length === 0) throw new Error('Incomplete pagination: non-null nextCursor with empty matches')
    if (nextCursor <= prevCursor || nextCursor !== parsedMatches.at(-1)!.id) {
      throw new Error(`Inconsistent nextCursor ${nextCursor} for page ending at match ${parsedMatches.at(-1)!.id}`)
    }
  }

  return {
    season: {
      id: season.id,
      game: season.game,
      startsAt: season.startsAt,
      endsAt: season.endsAt,
    },
    participants: parsedParticipants,
    rounds: parsedRounds,
    matches: parsedMatches,
    nextCursor: nextCursor as number | null,
  }
}

/**
 * Fetches all finalized matches for a season via the protected ladder endpoint,
 * validating every page, deduplicating metadata and rejecting inconsistent records.
 */
export async function loadSeasonData(
  api: LadderApi,
  seasonId: number,
  options: LoadSeasonOptions = {},
): Promise<SeasonDataset> {
  if (!isSafeInt(seasonId, 1)) throw new Error(`Invalid season id: ${String(seasonId)}`)
  const pageSize = options.pageSize ?? DEFAULT_SEASON_PAGE_SIZE
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES
  if (!isSafeInt(pageSize, 1) || pageSize > MAX_SEASON_PAGE_SIZE) {
    throw new Error(`pageSize must be an integer between 1 and ${MAX_SEASON_PAGE_SIZE}`)
  }
  if (!isSafeInt(maxPages, 1)) throw new Error('maxPages must be a positive integer')

  let season: SeasonMatchesPage['season'] | null = null
  const participants = new Map<number, SeasonParticipant>()
  const rounds = new Map<number, SeasonRoundData>()
  const matches: SeasonMatch[] = []
  const seenMatches = new Set<number>()

  let cursor = 0
  for (let pageNumber = 0; pageNumber < maxPages; pageNumber++) {
    const query = cursor === 0 ? `limit=${pageSize}` : `after=${cursor}&limit=${pageSize}`
    const path = `/api/ladder/seasons/${seasonId}/matches?${query}`
    const response = await api(path, { method: 'GET' })
    if (!response.ok) {
      throw new Error(`Season request failed (${path}): HTTP ${response.status}`)
    }
    let json: unknown
    try {
      json = await response.json()
    } catch {
      throw new Error(`Season response is not valid JSON (${path})`)
    }
    const page = validatePage(json, seasonId, cursor)

    if (!season) {
      season = page.season
    } else if (
      season.game !== page.season.game ||
      season.startsAt !== page.season.startsAt ||
      season.endsAt !== page.season.endsAt
    ) {
      throw new Error(`Inconsistent season metadata across pages for season ${seasonId}`)
    }

    for (const p of page.participants) {
      const existing = participants.get(p.id)
      if (!existing) {
        participants.set(p.id, p)
      } else if (existing.kind !== p.kind || existing.house !== p.house) {
        throw new Error(`Conflicting participant record for user ${p.id}`)
      }
    }

    for (const r of page.rounds) {
      let round = rounds.get(r.id)
      if (!round) {
        round = { id: r.id, closedAt: r.closedAt, entrants: new Map() }
        rounds.set(r.id, round)
      } else if (round.closedAt !== r.closedAt) {
        throw new Error(`Conflicting closedAt timestamp for round ${r.id}`)
      }
      for (const e of r.entrants) {
        const existing = round.entrants.get(e.id)
        if (!existing) {
          round.entrants.set(e.id, e)
        } else if (
          existing.version !== e.version ||
          existing.mu !== e.mu ||
          existing.sigma !== e.sigma ||
          existing.points !== e.points ||
          existing.placement !== e.placement
        ) {
          throw new Error(`Conflicting snapshot for round ${r.id}, user ${e.id}`)
        }
      }
    }

    for (const m of page.matches) {
      if (seenMatches.has(m.id)) throw new Error(`Duplicate match id ${m.id} across pages`)
      const round = rounds.get(m.roundId)
      if (!round) throw new Error(`Match ${m.id} references missing round snapshot ${m.roundId}`)
      for (const p of m.players) {
        if (!participants.has(p.userId)) {
          throw new Error(`Match ${m.id} references missing participant ${p.userId}`)
        }
        if (!round.entrants.has(p.userId)) {
          throw new Error(`Match ${m.id} is missing snapshot for user ${p.userId} in round ${m.roundId}`)
        }
      }
      seenMatches.add(m.id)
      matches.push(m)
    }

    if (page.nextCursor === null) {
      return { season: season!, participants, rounds, matches }
    }
    cursor = page.nextCursor
  }

  throw new Error(`Season ${seasonId} pagination exceeded maxPages (${maxPages})`)
}

function readJsonGameAndVersion(text: string): { game?: unknown; version?: unknown } | null {
  try {
    const parsed: unknown = JSON.parse(text)
    if (!isObject(parsed)) return null
    return { game: parsed.game, version: parsed.version }
  } catch {
    return null
  }
}

/**
 * Parses, replays, and cross-checks a single untrusted replay text against its season match record.
 * Never executes bot source code.
 */
export function validateMatchReplay(
  expectedGame: string,
  match: SeasonMatch,
  rawText: string,
  maxReplayBytes = DEFAULT_MAX_REPLAY_BYTES,
): { ok: true; value: ValidatedMatchReplay } | { ok: false; skipped: SkippedReplay } {
  const skip = (status: ReplaySkipStatus, reason: string) => ({
    ok: false as const,
    skipped: { matchId: match.id, roundId: match.roundId, status, reason },
  })
  if (match.void) return skip('void', 'Match was void')
  if (expectedGame !== snakeRoyale.id) {
    return skip('incompatible', `Unsupported season game: ${expectedGame}`)
  }
  if (Buffer.byteLength(rawText, 'utf8') > maxReplayBytes) {
    return skip('invalid', `Replay exceeded ${maxReplayBytes} bytes`)
  }
  const peek = readJsonGameAndVersion(rawText)
  if (!peek) return skip('invalid', 'Replay is not valid JSON')
  if (peek.game !== snakeRoyale.id || peek.version !== snakeRoyale.version) {
    return skip(
      'incompatible',
      `Replay targets ${String(peek.game)} ${String(peek.version)}, expected ${snakeRoyale.id} ${snakeRoyale.version}`,
    )
  }

  let replay: Replay<Direction>
  try {
    replay = parseReplay(rawText, snakeRoyale) as Replay<Direction>
  } catch (error) {
    return skip('invalid', error instanceof Error ? error.message : 'Replay failed shape validation')
  }

  if (replay.bots.length !== match.players.length || match.players.length !== snakeRoyale.players) {
    return skip(
      'invalid',
      `Participant count mismatch (replay ${replay.bots.length}, match ${match.players.length})`,
    )
  }
  if (replay.actions.length !== match.turns) {
    return skip('invalid', `Turn count mismatch (replay ${replay.actions.length}, match ${match.turns})`)
  }

  let states: State[]
  try {
    states = playReplay(snakeRoyale, replay)
  } catch (error) {
    return skip('invalid', error instanceof Error ? error.message : 'Replay failed engine verification')
  }

  const expectedPlaces = match.players.map((p) => p.place)
  const actualPlaces = replay.result.places
  if (
    actualPlaces.length !== expectedPlaces.length ||
    actualPlaces.some((place, seat) => place !== expectedPlaces[seat])
  ) {
    return skip('invalid', 'Replay placements do not match match_players')
  }

  return { ok: true, value: { match, replay, states } }
}

/**
 * Fetches and validates replays for all matches in a season dataset using bounded concurrency.
 * Missing, incompatible, invalid, and void matches are reported separately and never silently dropped.
 */
export async function loadSeasonReplays(
  dataset: SeasonDataset,
  fetchReplay: ReplayFetch,
  options: LoadReplaysOptions = {},
): Promise<ReplayLoadResult> {
  const concurrency = Math.max(
    1,
    Math.min(options.concurrency ?? DEFAULT_REPLAY_CONCURRENCY, MAX_REPLAY_CONCURRENCY),
  )
  const maxReplayBytes = options.maxReplayBytes ?? DEFAULT_MAX_REPLAY_BYTES

  const entries = await mapPool(dataset.matches, concurrency, async (match) => {
    if (match.void || match.replayPath === null) {
      return {
        ok: false as const,
        skipped: { matchId: match.id, roundId: match.roundId, status: 'void' as const, reason: 'Match was void' },
      }
    }
    if (dataset.season.game !== snakeRoyale.id) {
      return {
        ok: false as const,
        skipped: {
          matchId: match.id,
          roundId: match.roundId,
          status: 'incompatible' as const,
          reason: `Unsupported season game: ${dataset.season.game}`,
        },
      }
    }

    let response: Response
    try {
      response = await fetchReplay(match.id)
    } catch (error) {
      return {
        ok: false as const,
        skipped: {
          matchId: match.id,
          roundId: match.roundId,
          status: 'unavailable' as const,
          reason: error instanceof Error ? error.message : 'Replay fetch failed',
        },
      }
    }
    if (response.status >= 300 && response.status < 400) {
      return {
        ok: false as const,
        skipped: {
          matchId: match.id,
          roundId: match.roundId,
          status: 'unavailable' as const,
          reason: `Replay request unexpectedly redirected (HTTP ${response.status})`,
        },
      }
    }
    if (!response.ok) {
      return {
        ok: false as const,
        skipped: {
          matchId: match.id,
          roundId: match.roundId,
          status: 'unavailable' as const,
          reason: `Replay request returned HTTP ${response.status}`,
        },
      }
    }

    const declaredLength = response.headers.get('content-length')
    if (declaredLength !== null && /^[0-9]+$/.test(declaredLength) && Number(declaredLength) > maxReplayBytes) {
      return {
        ok: false as const,
        skipped: {
          matchId: match.id,
          roundId: match.roundId,
          status: 'invalid' as const,
          reason: `Replay exceeded ${maxReplayBytes} bytes`,
        },
      }
    }

    const body = await readBoundedText(response, maxReplayBytes)
    if (!body.ok) {
      return {
        ok: false as const,
        skipped: {
          matchId: match.id,
          roundId: match.roundId,
          status: body.kind === 'too_large' ? ('invalid' as const) : ('unavailable' as const),
          reason: body.reason,
        },
      }
    }

    return validateMatchReplay(dataset.season.game, match, body.text, maxReplayBytes)
  })

  const loaded: ValidatedMatchReplay[] = []
  const skipped: SkippedReplay[] = []
  for (const entry of entries) {
    if (entry.ok) loaded.push(entry.value)
    else skipped.push(entry.skipped)
  }
  return { loaded, skipped }
}
