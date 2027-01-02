import { hashBot, runMatch, type Bot } from '@arena/engine'
import { planRound } from '@arena/rating'
import { loadBot } from '@arena/runner'
import { planLadder, uploadLadder, type RoundFile } from '@arena/runner/ladder'
import type { Outcome } from '@arena/sandbox'
import { snakeRoyale, type Direction } from '@arena/snake-royale'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Me, SeasonMatch, SeasonMatchesPage } from '../src/types.ts'
import { dump, env, get, ladder, platform, request, signIn } from './helpers.ts'

afterAll(() => platform.close())

async function playFast(file: RoundFile): Promise<Outcome[]> {
  const plan = planRound(file.round.key, file.round.entrants.map((e) => ({ ...e, house: e.house !== null })), snakeRoyale.players)
  const entrants = new Map(file.round.entrants.map((e) => [e.id, e]))
  const hashes = new Map(
    await Promise.all(
      file.round.entrants.map(async (e) => [e.id, e.house ? await hashBot(loadBot(e.house).code) : e.hash] as const),
    ),
  )
  return plan.map(({ seed, seats }) => {
    const bots: Bot[] = seats.map((id, seat) => ({
      name: entrants.get(id)!.name,
      hash: hashes.get(id)!,
      act: (obs) => {
        const parsed = JSON.parse(obs) as {
          turn: number
          you: number
          snakes: { id: number; direction: Direction }[]
        }
        const me = parsed.snakes.find((s) => s.id === parsed.you)!
        const dirs: Direction[] = ['up', 'right', 'down', 'left']
        return { action: (parsed.turn + seat) % 5 === 0 ? dirs[(parsed.turn + seat) % 4]! : me.direction }
      },
    }))
    return { status: 'done', report: runMatch(snakeRoyale, seed, bots) }
  })
}

const BOT_MARKER = 'UNIQUE_PRIVATE_BOT_MARKER_40'
const ROUND_ONE_KEY = 'secret-round-one'
const ROUND_TWO_KEY = 'secret-round-two'
const SEASON_TWO_KEY = 'secret-season-two'
const VOID_MARKER = 'INTERNAL_VOID_STACK_TRACE_40'
const STRIKE_MARKER = 'PRIVATE_STRIKE_REASON_40'

let aliceId = 0
let bobId = 0
let roundOneId = 0
let roundTwoId = 0
let seasonTwoId = 0
let voidMatchId = 0
let roundOneAliceMu = 0
let roundTwoAliceMu = 0

function assertAllowedKeys(obj: object, allowed: readonly string[], label: string) {
  for (const key of Object.keys(obj)) {
    expect(allowed, `unexpected key "${key}" on ${label}`).toContain(key)
  }
}

async function collectAll(season: number, limit: number): Promise<{ matches: SeasonMatch[]; pages: SeasonMatchesPage[] }> {
  const matches: SeasonMatch[] = []
  const pages: SeasonMatchesPage[] = []
  let after: number | null = 0
  for (let i = 0; i < 100; i++) {
    const query = after === 0 ? `limit=${limit}` : `after=${after}&limit=${limit}`
    const response = await ladder(`/api/ladder/seasons/${season}/matches?${query}`)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    const page = (await response.json()) as SeasonMatchesPage
    pages.push(page)
    matches.push(...page.matches)
    if (page.nextCursor === null) return { matches, pages }
    expect(page.matches.length).toBeGreaterThan(0)
    expect(page.nextCursor).toBe(page.matches.at(-1)!.id)
    after = page.nextCursor
  }
  throw new Error('Pagination did not terminate')
}

beforeAll(async () => {
  const alice = await signIn('alice-private')
  const bob = await signIn('bob-private')
  aliceId = (await get<Me>(alice('/me'))).user!.id
  bobId = (await get<Me>(bob('/me'))).user!.id

  await alice('/submissions', { code: `${loadBot('flood').code}\n// ${BOT_MARKER} v1` })
  await bob('/submissions', { code: `${loadBot('greedy').code}\n// ${BOT_MARKER} bob` })

  // Round 1 in season 1
  const file1 = await planLadder(ladder, ROUND_ONE_KEY)
  roundOneId = file1.round.id
  roundOneAliceMu = file1.round.entrants.find((e) => e.id === aliceId)!.mu
  const outcomes1 = await playFast(file1)
  await uploadLadder(ladder, ROUND_ONE_KEY, outcomes1)

  // Alice updates bot version before round 2 so snapshots differ in version and mu/sigma.
  await alice('/submissions', { code: `${loadBot('hermit').code}\n// ${BOT_MARKER} v2` })
  const file2 = await planLadder(ladder, ROUND_TWO_KEY)
  roundTwoId = file2.round.id
  roundTwoAliceMu = file2.round.entrants.find((e) => e.id === aliceId)!.mu
  const outcomes2 = await playFast(file2)
  // Mark one match void with a private marker string and inject a private strike row.
  const firstDone = outcomes2.findIndex((o) => o.status === 'done')
  outcomes2[firstDone] = { status: 'void', player: 0, reason: VOID_MARKER }
  await uploadLadder(ladder, ROUND_TWO_KEY, outcomes2)
  voidMatchId = roundTwoId * 100_000 + firstDone

  await env.DB.prepare(
    'INSERT INTO strikes (user_id, match_id, turn, reason, disqualified) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(aliceId, roundOneId * 100_000, 1, STRIKE_MARKER, 0)
    .run()

  // Delete Bob's account so historical matches must preserve his stable ID anonymously.
  const deleted = await bob('/me/delete', { name: 'bob-private' })
  expect(deleted.status).toBe(200)

  // Create season 2 with one finished round.
  await env.DB.prepare('UPDATE seasons SET ends_at = 1 WHERE id = 1').run()
  const s2Plan = await planLadder(ladder, SEASON_TWO_KEY)
  seasonTwoId = s2Plan.round.season
  await uploadLadder(ladder, SEASON_TWO_KEY, await playFast(s2Plan))

  // Leave an open round in season 2 with a stray match row; it must never be returned.
  const open = await planLadder(ladder, 'unfinished-round')
  await env.DB.prepare('INSERT INTO matches (id, round_id, turns, void_reason) VALUES (?, ?, ?, NULL)')
    .bind(open.round.id * 100_000, open.round.id, 10)
    .run()

  // Add an empty season 3 with no finalized rounds.
  await env.DB.prepare('INSERT INTO seasons (game, starts_at, ends_at) VALUES (?, ?, ?)')
    .bind('snake-royale', 100, 200)
    .run()
}, 60_000)

test('requires a valid configured ladder token', async () => {
  const path = '/api/ladder/seasons/1/matches'
  for (const Authorization of ['', 'Bearer wrong', 'Bearer undefined', 'Basic abc']) {
    const res = await request(path, { headers: Authorization ? { Authorization } : {} })
    expect(res.status, Authorization).toBe(401)
  }
  const saved = env.LADDER_TOKEN
  delete env.LADDER_TOKEN
  try {
    expect((await request(path, { headers: { Authorization: 'Bearer undefined' } })).status).toBe(401)
  } finally {
    env.LADDER_TOKEN = saved
  }
})

test('rejects invalid season ids, cursors, limits and duplicate query parameters', async () => {
  for (const season of ['0', '-1', '1.5', 'abc', ' 1', '99999999999999999999']) {
    expect((await ladder(`/api/ladder/seasons/${encodeURIComponent(season)}/matches`)).status, season).toBe(400)
  }
  for (const query of [
    'after=-1',
    'after=abc',
    'after=1.0',
    'after=',
    'after=01',
    'after=1&after=2',
    'after=99999999999999999999',
    'limit=0',
    'limit=501',
    'limit=-5',
    'limit=10.0',
    'limit=abc',
    'limit=',
    'limit=05',
    'limit=5&limit=10',
  ]) {
    expect((await ladder(`/api/ladder/seasons/1/matches?${query}`)).status, query).toBe(400)
  }
})

test('returns 404 for nonexistent seasons and an empty page for empty seasons', async () => {
  expect((await ladder('/api/ladder/seasons/999/matches')).status).toBe(404)
  const res = await ladder('/api/ladder/seasons/3/matches')
  expect(res.status).toBe(200)
  expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  expect(await res.json()).toEqual({
    season: { id: 3, game: 'snake-royale', startsAt: 100, endsAt: 200 },
    participants: [],
    rounds: [],
    matches: [],
    nextCursor: null,
  })
})

test('paginates cleanly without missing or duplicate matches, including exact-multiple page sizes', async () => {
  const full = await collectAll(1, 200)
  expect(full.matches.length).toBeGreaterThan(20)
  const ids = full.matches.map((m) => m.id)
  expect(ids).toEqual([...ids].sort((a, b) => a - b))
  expect(new Set(ids).size).toBe(ids.length)

  // Small page size forces multiple round-trips across round boundaries.
  const paged = await collectAll(1, 5)
  expect(paged.pages.length).toBeGreaterThan(3)
  expect(paged.matches).toEqual(full.matches)
  expect(paged.pages.at(-1)!.nextCursor).toBeNull()

  // Pick a limit that evenly divides the total when possible by starting after the remainder.
  const offset = full.matches.length % 5
  if (offset > 0) {
    const startAfter = full.matches[offset - 1]!.id
    let cursor: number | null = startAfter
    const collected: number[] = []
    let lastPage!: SeasonMatchesPage
    while (cursor !== null) {
      const res = await ladder(`/api/ladder/seasons/1/matches?after=${cursor}&limit=5`)
      lastPage = (await res.json()) as SeasonMatchesPage
      collected.push(...lastPage.matches.map((m) => m.id))
      cursor = lastPage.nextCursor
    }
    expect(collected).toEqual(ids.slice(offset))
    expect(lastPage.matches).toHaveLength(5)
    expect(lastPage.nextCursor).toBeNull()
  }
})

test('isolates seasons and excludes unfinished rounds', async () => {
  const s1 = await collectAll(1, 200)
  const s2 = await collectAll(seasonTwoId, 200)
  expect(s1.matches.every((m) => m.roundId === roundOneId || m.roundId === roundTwoId)).toBe(true)
  expect(s2.matches.every((m) => m.roundId !== roundOneId && m.roundId !== roundTwoId)).toBe(true)
  // Unfinished round in season 2 must never appear.
  const unfinishedRoundId = Math.max(...s2.matches.map((m) => m.roundId)) + 1
  expect(s2.matches.some((m) => m.roundId >= unfinishedRoundId)).toBe(false)
  expect(s2.pages[0]!.rounds.some((r) => r.id >= unfinishedRoundId)).toBe(false)
})

test('preserves seat ordering, historical snapshots, deleted-user anonymization and void matches', async () => {
  const { matches, pages } = await collectAll(1, 200)
  const page = pages[0]!
  expect(page.season.id).toBe(1)
  expect(page.season.game).toBe('snake-royale')

  // Seat ordering is strictly 0, 1, 2, 3.
  for (const m of matches) {
    expect(m.players.map((p) => p.seat)).toEqual([0, 1, 2, 3])
  }

  // Void match reports void=true, replayPath=null, and null placements without leaking error text.
  const voidMatch = matches.find((m) => m.id === voidMatchId)!
  expect(voidMatch).toMatchObject({ void: true, turns: 0, replayPath: null })
  expect(voidMatch.players.every((p) => p.place === null)).toBe(true)

  // Normal match gives a relative public replay path.
  const doneMatch = matches.find((m) => !m.void)!
  expect(doneMatch.replayPath).toBe(`/api/matches/${doneMatch.id}`)

  // Historical snapshots remain distinct per round.
  const r1 = page.rounds.find((r) => r.id === roundOneId)!
  const r2 = page.rounds.find((r) => r.id === roundTwoId)!
  const a1 = r1.entrants.find((e) => e.id === aliceId)!
  const a2 = r2.entrants.find((e) => e.id === aliceId)!
  expect(a1.mu).toBe(roundOneAliceMu)
  expect(a2.mu).toBe(roundTwoAliceMu)
  expect(a2.version).toBeGreaterThan(a1.version)
  expect(a2.placement).toBe(true)
  expect(a1.points).toBe(Math.round((a1.mu - 3 * a1.sigma) * 100))

  // Deleted participant remains present with stable ID and anonymized metadata.
  const deletedBob = page.participants.find((p) => p.id === bobId)!
  expect(deletedBob).toEqual({ id: bobId, kind: 'deleted', house: null })
  expect(matches.some((m) => m.players.some((p) => p.userId === bobId))).toBe(true)
})

test('exposes only allowlisted fields, leaks no code or secrets, and is strictly read-only', async () => {
  const before = await dump()
  const res = await ladder('/api/ladder/seasons/1/matches?limit=200')
  const raw = await res.text()
  const page = JSON.parse(raw) as SeasonMatchesPage

  // Strict allowlist check on every nested object.
  assertAllowedKeys(page, ['season', 'participants', 'rounds', 'matches', 'nextCursor'], 'page')
  assertAllowedKeys(page.season, ['id', 'game', 'startsAt', 'endsAt'], 'season')
  for (const p of page.participants) assertAllowedKeys(p, ['id', 'kind', 'house'], 'participant')
  for (const r of page.rounds) {
    assertAllowedKeys(r, ['id', 'closedAt', 'entrants'], 'round')
    for (const e of r.entrants) assertAllowedKeys(e, ['id', 'version', 'mu', 'sigma', 'points', 'placement'], 'entrant')
  }
  for (const m of page.matches) {
    assertAllowedKeys(m, ['id', 'roundId', 'turns', 'void', 'replayPath', 'players'], 'match')
    for (const pl of m.players) assertAllowedKeys(pl, ['seat', 'userId', 'place', 'rivals'], 'player')
  }

  // No sensitive strings or source code anywhere in the payload.
  for (const forbidden of [
    BOT_MARKER,
    'function act(',
    'alice-private',
    'bob-private',
    'deleted.',
    'Deleted player',
    ROUND_ONE_KEY,
    ROUND_TWO_KEY,
    VOID_MARKER,
    STRIKE_MARKER,
    platform.env.LADDER_TOKEN!,
  ]) {
    expect(raw, forbidden).not.toContain(forbidden)
  }

  // Database state is untouched.
  expect(await dump()).toEqual(before)
})
