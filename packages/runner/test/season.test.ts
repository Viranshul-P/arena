import { runMatch, type Bot, type Replay } from '@arena/engine'
import { snakeRoyale, type Direction } from '@arena/snake-royale'
import { expect, test } from 'vitest'
import type { SeasonMatch, SeasonMatchesPage } from '@arena/api/types'
import type { LadderApi } from '../src/ladder.ts'
import {
  createLadderApi,
  createPublicReplayFetcher,
  loadSeasonData,
  loadSeasonReplays,
  normalizeArenaOrigin,
  validateMatchReplay,
} from '../src/season.ts'

function makeReplay(seed = 1, names = ['A', 'B', 'C', 'D']): Replay<Direction> {
  const bots: Bot[] = names.map((name, seat) => ({
    name,
    hash: `hash-${seat}`,
    act: (obs) => {
      const parsed = JSON.parse(obs) as { snakes: { id: number; direction: Direction }[]; you: number }
      const me = parsed.snakes.find((s) => s.id === parsed.you)!
      return { action: me.direction }
    },
  }))
  return runMatch(snakeRoyale, seed, bots).replay
}

function pageFor(
  matches: SeasonMatch[],
  nextCursor: number | null,
  overrides: Partial<SeasonMatchesPage> = {},
): SeasonMatchesPage {
  return {
    season: { id: 1, game: 'snake-royale', startsAt: 100, endsAt: 200 },
    participants: [
      { id: 1, kind: 'house', house: 'random' },
      { id: 2, kind: 'player', house: null },
      { id: 3, kind: 'player', house: null },
      { id: 4, kind: 'deleted', house: null },
    ],
    rounds: [
      {
        id: 1,
        closedAt: 150,
        entrants: [1, 2, 3, 4].map((id) => ({ id, version: id === 1 ? 0 : id, mu: 25, sigma: 8, points: 100, placement: false })),
      },
    ],
    matches,
    nextCursor,
    ...overrides,
  }
}

function matchFromReplay(id: number, replay: Replay<Direction>, voided = false): SeasonMatch {
  return {
    id,
    roundId: 1,
    turns: voided ? 0 : replay.actions.length,
    void: voided,
    replayPath: voided ? null : `/api/matches/${id}`,
    players: replay.result.places.map((place, seat) => ({
      seat,
      userId: seat + 1,
      place: voided ? null : place,
      rivals: 300,
    })),
  }
}

test('loadSeasonData paginates, deduplicates participants and rounds, and returns normalized maps', async () => {
  const r1 = makeReplay(10)
  const r2 = makeReplay(11)
  const m1 = matchFromReplay(100_000, r1)
  const m2 = matchFromReplay(100_001, r2)
  const calls: string[] = []
  const api: LadderApi = async (path) => {
    calls.push(path)
    if (calls.length === 1) return Response.json(pageFor([m1], m1.id))
    return Response.json(pageFor([m2], null))
  }

  const data = await loadSeasonData(api, 1, { pageSize: 1 })
  expect(calls).toEqual([
    '/api/ladder/seasons/1/matches?limit=1',
    '/api/ladder/seasons/1/matches?after=100000&limit=1',
  ])
  expect(data.matches).toEqual([m1, m2])
  expect(data.participants.size).toBe(4)
  expect(data.participants.get(4)).toEqual({ id: 4, kind: 'deleted', house: null })
  expect(data.rounds.size).toBe(1)
  expect(data.rounds.get(1)!.entrants.size).toBe(4)
})

test('loadSeasonData rejects malformed responses, conflicting records and stalled pagination', async () => {
  const replay = makeReplay(1)
  const match = matchFromReplay(100_000, replay)

  const badResponses: [string, unknown][] = [
    ['non-object', []],
    ['wrong season id', pageFor([match], null, { season: { id: 2, game: 'snake-royale', startsAt: 1, endsAt: 2 } })],
    ['bad participant kind', pageFor([match], null, { participants: [{ id: 1, kind: 'admin' as never, house: null }] })],
    ['deleted with house', pageFor([match], null, { participants: [{ id: 1, kind: 'deleted', house: 'flood' }] })],
    ['unexpected replayPath', pageFor([{ ...match, replayPath: 'https://evil.example/r.json' }], null)],
    ['missing round snapshot', pageFor([match], null, { rounds: [] })],
    ['empty matches with nextCursor', pageFor([], 100_000)],
    ['nextCursor mismatch', pageFor([match], 100_005)],
    ['unordered seats', pageFor([{ ...match, players: [...match.players].reverse() }], null)],
    ['duplicate userId in match', pageFor([{ ...match, players: match.players.map((p) => ({ ...p, userId: 1 })) }], null)],
    ['negative sigma', pageFor([match], null, {
      rounds: [{ id: 1, closedAt: 150, entrants: [1, 2, 3, 4].map((id) => ({ id, version: 1, mu: 25, sigma: -1, points: 0, placement: false })) }],
    })],
  ]

  for (const [label, body] of badResponses) {
    const api: LadderApi = async () => Response.json(body)
    await expect(loadSeasonData(api, 1), label).rejects.toThrow()
  }

  // Conflicting participant kind across pages.
  let call = 0
  const conflictApi: LadderApi = async () => {
    call++
    if (call === 1) return Response.json(pageFor([match], match.id))
    return Response.json(
      pageFor([matchFromReplay(100_001, makeReplay(2))], null, {
        participants: [
          { id: 1, kind: 'house', house: 'random' },
          { id: 2, kind: 'deleted', house: null },
          { id: 3, kind: 'player', house: null },
          { id: 4, kind: 'deleted', house: null },
        ],
      }),
    )
  }
  await expect(loadSeasonData(conflictApi, 1)).rejects.toThrow(/Conflicting participant/)

  // Non-JSON response and HTTP error.
  await expect(loadSeasonData(async () => new Response('not-json', { status: 200 }), 1)).rejects.toThrow(/valid JSON/)
  await expect(loadSeasonData(async () => new Response('denied', { status: 401 }), 1)).rejects.toThrow(/HTTP 401/)

  // Conflicting snapshot across pages.
  let snapCall = 0
  const snapConflict: LadderApi = async () => {
    snapCall++
    if (snapCall === 1) return Response.json(pageFor([match], match.id))
    return Response.json(
      pageFor([matchFromReplay(100_001, makeReplay(2))], null, {
        rounds: [
          {
            id: 1,
            closedAt: 150,
            entrants: [1, 2, 3, 4].map((id) => ({ id, version: id === 2 ? 99 : id, mu: 25, sigma: 8, points: 100, placement: false })),
          },
        ],
      }),
    )
  }
  await expect(loadSeasonData(snapConflict, 1)).rejects.toThrow(/Conflicting snapshot/)

  // Invalid options.
  await expect(loadSeasonData(async () => Response.json(pageFor([], null)), 0)).rejects.toThrow(/Invalid season/)
  await expect(loadSeasonData(async () => Response.json(pageFor([], null)), 1, { pageSize: 501 })).rejects.toThrow(/pageSize/)
})

test('createPublicReplayFetcher validates origins and never sends authorization headers', async () => {
  expect(normalizeArenaOrigin('https://arena.example/some/path?x=1')).toBe('https://arena.example')
  expect(() => normalizeArenaOrigin('ftp://arena.example')).toThrow(/http or https/)
  expect(() => normalizeArenaOrigin('https://user:pass@arena.example')).toThrow(/credentials/)

  const seen: { url: string; hasAuth: boolean }[] = []
  const fetcher = createPublicReplayFetcher('https://arena.example/ignored', async (input, init) => {
    const headers = new Headers(init?.headers)
    seen.push({ url: String(input), hasAuth: headers.has('authorization') })
    return new Response('{}', { status: 200 })
  })
  await fetcher(100_042)
  expect(seen).toEqual([{ url: 'https://arena.example/api/matches/100042', hasAuth: false }])
  expect(() => fetcher(-1)).toThrow(/Invalid match id/)
})

test('createLadderApi disallows redirects and restricts paths so the token cannot leak cross-origin', async () => {
  const seen: { url: string; redirect?: RequestRedirect; auth: string | null }[] = []
  const api = createLadderApi('https://arena.example', 'secret-token', async (input, init) => {
    const headers = new Headers(init?.headers)
    seen.push({ url: String(input), redirect: init?.redirect, auth: headers.get('authorization') })
    return new Response('{}', { status: 200 })
  })
  await api('/api/ladder/seasons/1/matches?limit=10')
  expect(seen).toEqual([
    { url: 'https://arena.example/api/ladder/seasons/1/matches?limit=10', redirect: 'error', auth: 'Bearer secret-token' },
  ])
  expect(() => api('/api/matches/1')).toThrow(/\/api\/ladder\//)
  expect(() => createLadderApi('https://arena.example', '')).toThrow(/ARENA_LADDER_TOKEN/)
})

test('loadSeasonReplays cancels oversized streaming bodies without Content-Length and rejects redirects', async () => {
  const replay = makeReplay(201)
  const match = matchFromReplay(100_000, replay)
  const redirectMatch = matchFromReplay(100_001, makeReplay(202))
  const data = await loadSeasonData(async () => Response.json(pageFor([match, redirectMatch], null)), 1)

  let chunksPulled = 0
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunksPulled++
      controller.enqueue(new Uint8Array(64).fill(65))
      if (chunksPulled >= 100) controller.close()
    },
    cancel() {
      cancelled = true
    },
  })

  const result = await loadSeasonReplays(
    data,
    async (id) => {
      if (id === redirectMatch.id) return new Response(null, { status: 302, headers: { Location: 'https://evil.example/' } })
      return new Response(stream, { status: 200 })
    },
    { maxReplayBytes: 128 },
  )
  expect(result.loaded).toHaveLength(0)
  expect(cancelled).toBe(true)
  expect(chunksPulled).toBeLessThan(10)
  const byId = new Map(result.skipped.map((s) => [s.matchId, s.status]))
  expect(byId.get(match.id)).toBe('invalid')
  expect(byId.get(redirectMatch.id)).toBe('unavailable')
})

test('loadSeasonReplays distinguishes void, unavailable, incompatible and invalid replays with bounded concurrency', async () => {
  const validReplay = makeReplay(101)
  const validMatch = matchFromReplay(100_000, validReplay)
  const voidMatch = matchFromReplay(100_001, validReplay, true)
  const missingMatch = matchFromReplay(100_002, makeReplay(102))
  const incompatibleMatch = matchFromReplay(100_003, makeReplay(103))
  const badHashMatch = matchFromReplay(100_004, makeReplay(104))
  const badPlaceMatch = matchFromReplay(100_005, makeReplay(105))
  const oversizedMatch = matchFromReplay(100_006, makeReplay(106))

  const allMatches = [validMatch, voidMatch, missingMatch, incompatibleMatch, badHashMatch, badPlaceMatch, oversizedMatch]
  const data = await loadSeasonData(async () => Response.json(pageFor(allMatches, null)), 1)

  const tamperedHash = makeReplay(104)
  tamperedHash.hashes[1] = 'deadbeefdeadbeef'
  const wrongVersion = { ...makeReplay(103), version: '9.9.9' }
  const wrongPlaces = makeReplay(105)
  const badPlaceEntry: SeasonMatch = {
    ...badPlaceMatch,
    players: badPlaceMatch.players.map((p) => ({ ...p, place: p.place === 1 ? 2 : 1 })),
  }
  data.matches[5] = badPlaceEntry

  let active = 0
  let peak = 0
  const result = await loadSeasonReplays(
    data,
    async (matchId) => {
      active++
      peak = Math.max(peak, active)
      await new Promise((resolve) => setTimeout(resolve, 10))
      try {
        if (matchId === validMatch.id) return new Response(JSON.stringify(validReplay), { status: 200 })
        if (matchId === missingMatch.id) return new Response('missing', { status: 404 })
        if (matchId === incompatibleMatch.id) return new Response(JSON.stringify(wrongVersion), { status: 200 })
        if (matchId === badHashMatch.id) return new Response(JSON.stringify(tamperedHash), { status: 200 })
        if (matchId === badPlaceMatch.id) return new Response(JSON.stringify(wrongPlaces), { status: 200 })
        if (matchId === oversizedMatch.id) {
          return new Response('x'.repeat(200), { status: 200, headers: { 'Content-Length': '200' } })
        }
        throw new Error(`Should not fetch void match ${matchId}`)
      } finally {
        active--
      }
    },
    { concurrency: 2, maxReplayBytes: 50_000 },
  )

  expect(peak).toBeLessThanOrEqual(2)
  expect(result.loaded.map((r) => r.match.id)).toEqual([validMatch.id])

  const statusById = new Map(result.skipped.map((s) => [s.matchId, s.status]))
  expect(statusById.get(voidMatch.id)).toBe('void')
  expect(statusById.get(missingMatch.id)).toBe('unavailable')
  expect(statusById.get(incompatibleMatch.id)).toBe('incompatible')
  expect(statusById.get(badHashMatch.id)).toBe('invalid')
  expect(statusById.get(badPlaceMatch.id)).toBe('invalid')

  // Explicit byte-size enforcement without Content-Length.
  const tooBig = validateMatchReplay('snake-royale', validMatch, JSON.stringify(validReplay), 20)
  expect(tooBig.ok).toBe(false)
  if (!tooBig.ok) expect(tooBig.skipped.status).toBe('invalid')

  // Malformed JSON.
  const badJson = validateMatchReplay('snake-royale', validMatch, '{not valid')
  expect(badJson.ok).toBe(false)
  if (!badJson.ok) expect(badJson.skipped.status).toBe('invalid')

  // Turn-count mismatch.
  const wrongTurns = validateMatchReplay('snake-royale', { ...validMatch, turns: validMatch.turns + 1 }, JSON.stringify(validReplay))
  expect(wrongTurns.ok).toBe(false)
  if (!wrongTurns.ok) expect(wrongTurns.skipped.status).toBe('invalid')
})
