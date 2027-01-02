import { NEW_RATING, points, reopen } from '@arena/rating'
import { Hono } from 'hono'
import { DAY, gameOf, Problem, type App, type Env } from './env.ts'
import { cleanupDeletedCode } from './players.ts'
import { latestSeason } from './tables.ts'
import type {
  ParticipantKind,
  Round,
  RoundResults,
  SeasonMatch,
  SeasonMatchPlayer,
  SeasonMatchesPage,
  SeasonParticipant,
  SeasonRoundEntrant,
  SeasonRoundSnapshot,
  SnapshotEntrant,
} from './types.ts'

const SEASON_DAYS = 42
const DEFAULT_PAGE_LIMIT = 200
const MAX_PAGE_LIMIT = 500

/** Only the ladder runner's plan and upload steps know the token. The step that runs bots does not. */
export const ladder = new Hono<App>()

ladder.use(async (c, next) => {
  const digest = async (text: string) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  const token = c.env.LADDER_TOKEN
  const [given, wanted] = await Promise.all([digest(c.req.header('Authorization') ?? ''), digest(`Bearer ${token}`)])
  // Compares every byte, so the time taken gives nothing away.
  const wrong = given.reduce((sum, byte, i) => sum | (byte ^ wanted[i]!), 0)
  if (!token || wrong !== 0) throw new Problem(401, 'Wrong ladder token')
  await next()
})

interface RoundRow {
  id: number
  game: string
  key: string
  season_id: number
  snapshot: string
  digest: string | null
}
const show = (r: RoundRow): Round => ({
  id: r.id,
  game: r.game,
  key: r.key,
  season: r.season_id,
  done: r.digest !== null,
  entrants: JSON.parse(r.snapshot) as SnapshotEntrant[],
})

/**
 * Opens a round of one game, or returns the one that already has this key. If an earlier round of that game
 * never finished, that one is returned instead, because rounds must be applied in order.
 */
ladder.post('/rounds', async (c) => {
  const { key, game: wanted } = await c.req.json<{ key?: unknown; game?: unknown }>()
  if (typeof key !== 'string' || !/^[\w.-]{1,40}$/.test(key)) throw new Problem(400, 'Bad round key')
  const game = gameOf(c, wanted)
  const find = () =>
    c.env.DB.prepare('SELECT * FROM rounds WHERE game = ?1 AND (key = ?2 OR digest IS NULL) ORDER BY key = ?2 DESC, id LIMIT 1')
      .bind(game, key)
      .first<RoundRow>()
  const existing = await find()
  if (existing) return c.json(show(existing))

  const season = await openSeason(c.env, game)
  const entrants = await takeSnapshot(c.env, game, season)
  // If two runners race, one insert wins and both read the winner back.
  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO rounds (game, key, season_id, snapshot, opened_at) SELECT ?1, ?2, ?3, ?4, ?5
     WHERE NOT EXISTS (SELECT 1 FROM rounds WHERE game = ?1 AND digest IS NULL)`,
  )
    .bind(game, key, season, JSON.stringify(entrants), Date.now())
    .run()
  return c.json(show((await find())!))
})

async function openSeason(env: Env, game: string): Promise<number> {
  const now = Date.now()
  const season = await latestSeason(env, game)
  if (season && now < season.ends_at) return season.id
  const made = await env.DB.prepare('INSERT INTO seasons (game, starts_at, ends_at) VALUES (?, ?, ?) RETURNING id')
    .bind(game, now, now + SEASON_DAYS * DAY)
    .first<{ id: number }>()
  return made!.id
}

async function takeSnapshot(env: Env, game: string, season: number): Promise<SnapshotEntrant[]> {
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.name, u.house, COALESCE(v.id, 0) AS version, COALESCE(v.hash, '') AS hash, r.mu, r.sigma, r.version_id AS rated
     FROM users u
     LEFT JOIN versions v ON v.id = (SELECT MAX(id) FROM versions WHERE user_id = u.id AND game = ?1)
     LEFT JOIN ratings r ON r.user_id = u.id AND r.season_id = ?2
     WHERE u.kind <> 'deleted' AND (v.id IS NOT NULL OR (u.house IS NOT NULL AND u.game = ?1)) ORDER BY u.id`,
  )
    .bind(game, season)
    .all<Omit<SnapshotEntrant, 'placement' | 'mu' | 'sigma'> & { mu: number | null; sigma: number | null; rated: number | null }>()
  return results.map(({ mu, sigma, rated, ...bot }) => {
    const rating = mu === null || sigma === null ? NEW_RATING : { mu, sigma }
    const placement = rated !== bot.version
    return { ...bot, ...(placement ? reopen(rating) : rating), placement }
  })
}

ladder.get('/code/:version{[0-9]+}', async (c) => {
  const version = await c.env.DB.prepare('SELECT user_id, hash FROM versions WHERE id = ?')
    .bind(Number(c.req.param('version')))
    .first<{ user_id: number; hash: string }>()
  const file = version && (await c.env.FILES.get(`code/${version.user_id}/${version.hash}`))
  if (!file) throw new Problem(404, 'No such version')
  return c.body(file.body as unknown as ReadableStream)
})

/** Replays go up one at a time before the results. Sending one twice writes the same file. */
ladder.put('/matches/:id{[0-9]+}', async (c) => {
  await c.env.FILES.put(`replays/${c.req.param('id')}.json`, await c.req.arrayBuffer())
  return c.json({ ok: true })
})

ladder.post('/rounds/:id{[0-9]+}/results', async (c) => {
  const { DB } = c.env
  const id = Number(c.req.param('id'))
  const body = await c.req.json<RoundResults>()
  const find = () => DB.prepare('SELECT game, season_id, digest FROM rounds WHERE id = ?').bind(id).first<{ game: string; season_id: number; digest: string | null }>()
  const round = await find()
  if (!round) throw new Problem(404, 'No such round')
  if (typeof body.digest !== 'string' || body.digest === '') throw new Problem(400, 'The results have no digest')
  if (gameOf(c, body.game) !== round.game) throw new Problem(409, 'These results are for another game. Nothing was changed')

  const clean = async () => {
    try {
      await cleanupDeletedCode(c.env)
    } catch (error) {
      // The round is already committed; leftover versions stay eligible for cleanup on the next upload.
      console.error(error)
    }
  }
  if (round.digest === null) {
    // SQLite unpacks the lists, so the Worker spends almost no CPU however large the round is.
    // The batch is one transaction, and every write checks that the round is still open.
    const open = 'EXISTS (SELECT 1 FROM rounds WHERE id = ?1 AND digest IS NULL)'
    const active = "EXISTS (SELECT 1 FROM users WHERE id = json_extract(value, '$.user') AND kind <> 'deleted')"
    const get = (...names: string[]) => names.map((n) => `json_extract(value, '$.${n}')`).join(', ')
    const now = Date.now()
    const ratings = JSON.stringify(body.ratings)
    await DB.batch([
      DB.prepare(`INSERT INTO matches (id, round_id, turns, void_reason) SELECT json_extract(value, '$.id'), ?1, ${get('turns', 'void_reason')} FROM json_each(?2) WHERE ${open}`)
        .bind(id, JSON.stringify(body.matches)),
      DB.prepare(`INSERT INTO match_players (match_id, seat, user_id, place, rivals) SELECT ${get('match', 'seat', 'user', 'place', 'rivals')} FROM json_each(?2) WHERE ${open}`)
        .bind(id, JSON.stringify(body.players)),
      DB.prepare(
        `INSERT INTO ratings (season_id, user_id, version_id, mu, sigma, points, played, wins)
         SELECT ?3, ${get('user', 'version', 'mu', 'sigma', 'points', 'played', 'wins')} FROM json_each(?2) WHERE ${open} AND ${active}
         ON CONFLICT (season_id, user_id) DO UPDATE SET version_id = excluded.version_id, mu = excluded.mu, sigma = excluded.sigma,
           points = excluded.points, played = played + excluded.played, wins = wins + excluded.wins`,
      ).bind(id, ratings, round.season_id),
      DB.prepare(
        `INSERT INTO history (user_id, season_id, round_id, closed_at, points)
         SELECT json_extract(value, '$.user'), ?3, ?1, ?4, json_extract(value, '$.points') FROM json_each(?2) WHERE ${open} AND ${active}`,
      ).bind(id, ratings, round.season_id, now),
      DB.prepare(
        // Cut here too, because this limit must not depend on what the runner sent. Old runners send no list.
        `INSERT OR IGNORE INTO strikes (user_id, match_id, turn, reason, disqualified)
         SELECT ${get('user', 'match', 'turn')}, substr(json_extract(value, '$.reason'), 1, 200), json_extract(value, '$.disqualified')
         FROM json_each(?2) WHERE ${open} AND ${active}`,
      ).bind(id, JSON.stringify(body.strikes ?? [])),
      DB.prepare('UPDATE rounds SET digest = ?2, closed_at = ?3 WHERE id = ?1 AND digest IS NULL').bind(id, body.digest, now),
    ])
    const after = await find()
    if (after!.digest === body.digest) {
      await clean()
      return c.json({ applied: true })
    }
  }
  const saved = round.digest ?? (await find())!.digest
  if (saved !== body.digest) throw new Problem(409, 'This round already has different results. Nothing was changed')
  await clean()
  return c.json({ applied: false })
})

function parseSafeInt(raw: string, pattern: RegExp, message: string): number {
  if (!pattern.test(raw)) throw new Problem(400, message)
  const value = Number(raw)
  if (!Number.isSafeInteger(value)) throw new Problem(400, message)
  return value
}

function singleQuery(values: string[] | undefined, name: string): string | undefined {
  if (!values || values.length === 0) return undefined
  if (values.length > 1) throw new Problem(400, `Duplicate ${name} parameter`)
  return values[0]
}

/**
 * Read-only paginated export of finalized matches for a season, behind the ladder token.
 * Uses explicit allowlisted projections so bot source code, hashes, logins, round keys, strikes
 * and credentials are never returned.
 */
ladder.get('/seasons/:season/matches', async (c) => {
  const seasonId = parseSafeInt(c.req.param('season'), /^[1-9][0-9]*$/, 'Bad season id')
  const rawAfter = singleQuery(c.req.queries('after'), 'after')
  const rawLimit = singleQuery(c.req.queries('limit'), 'limit')
  const after = rawAfter === undefined ? 0 : parseSafeInt(rawAfter, /^(0|[1-9][0-9]*)$/, 'Bad cursor')
  const limit =
    rawLimit === undefined ? DEFAULT_PAGE_LIMIT : parseSafeInt(rawLimit, /^[1-9][0-9]*$/, 'Bad limit')
  if (limit < 1 || limit > MAX_PAGE_LIMIT) {
    throw new Problem(400, `Limit must be an integer between 1 and ${MAX_PAGE_LIMIT}`)
  }

  c.header('Cache-Control', 'private, no-store')

  const season = await c.env.DB.prepare('SELECT id, game, starts_at, ends_at FROM seasons WHERE id = ?')
    .bind(seasonId)
    .first<{ id: number; game: string; starts_at: number; ends_at: number }>()
  if (!season) throw new Problem(404, 'No such season')

  const seasonMeta: SeasonMatchesPage['season'] = {
    id: season.id,
    game: season.game,
    startsAt: season.starts_at,
    endsAt: season.ends_at,
  }

  // Request one extra row to determine whether another page exists without a phantom empty tail page.
  const { results: rawMatches } = await c.env.DB.prepare(
    `SELECT m.id, m.round_id, m.turns, m.void_reason IS NOT NULL AS is_void
     FROM matches m
     JOIN rounds r ON r.id = m.round_id
     WHERE r.season_id = ?1 AND r.digest IS NOT NULL AND m.id > ?2
     ORDER BY m.id ASC
     LIMIT ?3`,
  )
    .bind(seasonId, after, limit + 1)
    .all<{ id: number; round_id: number; turns: number; is_void: number }>()

  if (rawMatches.length === 0) {
    return c.json<SeasonMatchesPage>({
      season: seasonMeta,
      participants: [],
      rounds: [],
      matches: [],
      nextCursor: null,
    })
  }

  const hasMore = rawMatches.length > limit
  const pageMatches = hasMore ? rawMatches.slice(0, limit) : rawMatches
  const matchIdsJson = JSON.stringify(pageMatches.map((m) => m.id))
  const roundIds = [...new Set(pageMatches.map((m) => m.round_id))].sort((a, b) => a - b)
  const roundIdsJson = JSON.stringify(roundIds)

  const [playerResult, roundResult, participantResult] = await c.env.DB.batch<unknown>([
    c.env.DB.prepare(
      `SELECT match_id, seat, user_id, place, rivals
       FROM match_players
       WHERE match_id IN (SELECT value FROM json_each(?1))
       ORDER BY match_id ASC, seat ASC`,
    ).bind(matchIdsJson),
    c.env.DB.prepare(
      `SELECT id, snapshot, closed_at
       FROM rounds
       WHERE id IN (SELECT value FROM json_each(?1)) AND season_id = ?2 AND digest IS NOT NULL
       ORDER BY id ASC`,
    ).bind(roundIdsJson, seasonId),
    c.env.DB.prepare(
      `SELECT id, kind, house
       FROM users
       WHERE id IN (
         SELECT DISTINCT user_id FROM match_players WHERE match_id IN (SELECT value FROM json_each(?1))
       )
       ORDER BY id ASC`,
    ).bind(matchIdsJson),
  ])

  const playerRows = playerResult!.results as {
    match_id: number
    seat: number
    user_id: number
    place: number | null
    rivals: number
  }[]
  const playersByMatch = new Map<number, SeasonMatchPlayer[]>()
  const usersByRound = new Map<number, Set<number>>()
  const matchToRound = new Map(pageMatches.map((m) => [m.id, m.round_id]))
  for (const row of playerRows) {
    let list = playersByMatch.get(row.match_id)
    if (!list) {
      list = []
      playersByMatch.set(row.match_id, list)
    }
    list.push({ seat: row.seat, userId: row.user_id, place: row.place, rivals: row.rivals })
    const roundId = matchToRound.get(row.match_id)
    if (roundId !== undefined) {
      let seen = usersByRound.get(roundId)
      if (!seen) {
        seen = new Set()
        usersByRound.set(roundId, seen)
      }
      seen.add(row.user_id)
    }
  }

  const participants: SeasonParticipant[] = (
    participantResult!.results as { id: number; kind: ParticipantKind; house: SeasonParticipant['house'] }[]
  ).map((u) => ({
    id: u.id,
    kind: u.kind,
    house: u.kind === 'deleted' ? null : u.house,
  }))

  const rounds: SeasonRoundSnapshot[] = (
    roundResult!.results as { id: number; snapshot: string; closed_at: number | null }[]
  ).map((r) => {
    const needed = usersByRound.get(r.id) ?? new Set<number>()
    const snapshot = JSON.parse(r.snapshot) as SnapshotEntrant[]
    const entrants: SeasonRoundEntrant[] = snapshot
      .filter((e) => needed.has(e.id))
      .sort((a, b) => a.id - b.id)
      .map((e) => ({
        id: e.id,
        version: e.version,
        mu: e.mu,
        sigma: e.sigma,
        points: points(e),
        placement: e.placement,
      }))
    return { id: r.id, closedAt: r.closed_at ?? 0, entrants }
  })

  const matches: SeasonMatch[] = pageMatches.map((m) => {
    const isVoid = m.is_void === 1
    return {
      id: m.id,
      roundId: m.round_id,
      turns: m.turns,
      void: isVoid,
      replayPath: isVoid ? null : `/api/matches/${m.id}`,
      players: playersByMatch.get(m.id) ?? [],
    }
  })

  return c.json<SeasonMatchesPage>({
    season: seasonMeta,
    participants,
    rounds,
    matches,
    nextCursor: hasMore ? pageMatches.at(-1)!.id : null,
  })
})
