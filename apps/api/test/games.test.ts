import { afterAll, beforeAll, expect, test } from 'vitest'
import { migrate, migrations, openPlatform } from '../scripts/platform.ts'
import site from '../src/index.ts'
import { SUBMISSIONS_A_DAY } from '../src/players.ts'
import type { CollegeRow, LatestRound, Leaderboard, League, Me, Profile, Round, RoundResults, Strike } from '../src/types.ts'
import { dump, env, get, ladder, platform, session, signIn, TEST_GAME, type Session } from './helpers.ts'

afterAll(() => platform.close())

let asha: Session
let ashaId: number
beforeAll(async () => {
  asha = await signIn('asha')
  ashaId = (await get<Me>(asha('/me'))).user!.id
  await asha('/submissions', { code: '// snake' })
  await asha('/submissions', { code: '// low bid', game: TEST_GAME })
  await env.DB.prepare("INSERT INTO users (kind, login, name, house, game, created_at) VALUES ('house', 'house.dice', 'Dice', 'random', ?, 0)")
    .bind(TEST_GAME)
    .run()
})

const openRound = (key: string, game?: string) =>
  ladder('/api/ladder/rounds', { method: 'POST', body: JSON.stringify({ key, game }) })

/** Made-up results: one match that everyone played, and the same points for all. The runner has its own tests. */
function finish(round: Round, points: number, game = round.game) {
  const match = round.id * 100_000
  const results: RoundResults = {
    game,
    digest: `${round.game} ${round.key}`,
    matches: [{ id: match, turns: 5, void_reason: null }],
    players: round.entrants.map((e, seat) => ({ match, seat, user: e.id, place: seat + 1, rivals: 0 })),
    ratings: round.entrants.map((e) => ({ user: e.id, version: e.version, mu: 25, sigma: 8, points, played: 1, wins: 0 })),
    strikes: [{ match, user: ashaId, turn: 0, reason: round.game, disqualified: false }],
  }
  return ladder(`/api/ladder/rounds/${round.id}/results`, { method: 'POST', body: JSON.stringify(results) })
}

test('two games share a database, and their rounds, ratings and matches do not mix', async () => {
  const snake = await get<Round>(openRound('day-1'))
  // The same key again, while the other game's round is still open.
  const low = await get<Round>(openRound('day-1', TEST_GAME))
  expect([snake.game, low.game]).toEqual(['snake-royale', TEST_GAME])
  expect(low.id).not.toBe(snake.id)
  expect(low.season).not.toBe(snake.season)
  expect(snake.entrants.map((e) => e.name).sort()).toEqual(['Glutton', 'Hermit', 'Surveyor', 'Wobble', 'asha'])
  expect(low.entrants.map((e) => e.name).sort()).toEqual(['Dice', 'asha'])

  // An unfinished round comes first, but only in its own game.
  expect((await get<Round>(openRound('day-2', TEST_GAME))).id).toBe(low.id)
  expect(await get(finish(low, 700))).toEqual({ applied: true })
  const next = await get<Round>(openRound('day-2', TEST_GAME))
  expect(next).toMatchObject({ game: TEST_GAME, key: 'day-2', season: low.season, done: false })
  expect((await get<Round>(openRound('day-2'))).id).toBe(snake.id)
  expect(await get(finish(snake, 300))).toEqual({ applied: true })

  const points = async (path: string) => (await get<Leaderboard>(session()(path))).rows.map((r) => [r.name, r.points])
  expect((await points('/leaderboard')).sort()).toEqual(snake.entrants.map((e) => [e.name, 300]).sort())
  expect((await points(`/leaderboard?game=${TEST_GAME}`)).sort()).toEqual(low.entrants.map((e) => [e.name, 700]).sort())
  expect(await points('/leaderboard?game=snake-royale')).toEqual(await points('/leaderboard'))
  // A season belongs to one game, so the other game does not have it.
  for (const path of ['/leaderboard', '/leaderboard/me']) {
    expect((await asha(`${path}?season=${low.season}`)).status).toBe(404)
    expect((await asha(`${path}?season=${low.season}&game=${TEST_GAME}`)).status).toBe(200)
  }

  const profile = (query = '') => get<Profile>(session()(`/players/asha${query}`))
  const matches = (p: Profile) => p.matches.map((m) => m.id)
  const [inSnake, inLow] = [await profile(), await profile(`?game=${TEST_GAME}`)]
  expect([inSnake.standing!.points, matches(inSnake), inSnake.versions]).toEqual([300, [snake.id * 100_000], 1])
  expect([inLow.standing!.points, matches(inLow), inLow.versions]).toEqual([700, [low.id * 100_000], 1])

  const latest = async (query = '') => (await get<LatestRound>(session()(`/rounds/latest${query}`))).round!.id
  expect([await latest(), await latest(`?game=${TEST_GAME}`)]).toEqual([snake.id, low.id])

  const reasons = async (query = '') => (await get<Strike[]>(asha(`/me/strikes${query}`))).map((s) => s.reason)
  expect([await reasons(), await reasons(`?game=${TEST_GAME}`)]).toEqual([['snake-royale'], [TEST_GAME]])

  const { code } = await get<{ code: string }>(asha('/leagues', { name: 'Both games' }))
  const league = async (query = '') => (await get<League>(asha(`/leagues/${code}${query}`))).rows[0]!.points
  expect([await league(), await league(`?game=${TEST_GAME}`)]).toEqual([300, 700])

  // A college needs three active players. All of these played Snake Royale, but only asha played the other game.
  const join = env.DB.prepare("INSERT INTO league_members (league_id, user_id) SELECT id, ? FROM leagues WHERE code = 'mit'")
  await env.DB.batch(snake.entrants.map((e) => join.bind(e.id)))
  const colleges = async (query = '') => (await get<CollegeRow[]>(asha(`/colleges${query}`))).map((college) => college.score)
  expect([await colleges(), await colleges(`?game=${TEST_GAME}`)]).toEqual([[300], []])
})

test('running any round twice changes nothing', async () => {
  const before = await dump()
  for (const [game, points] of [['snake-royale', 300], [TEST_GAME, 700]] as const) {
    const round = await get<Round>(openRound('day-1', game))
    expect(round.done).toBe(true)
    expect(await get(finish(round, points))).toEqual({ applied: false })
  }
  expect(await dump()).toEqual(before)
})

test('results for another game are refused', async () => {
  const round = await get<Round>(openRound('day-2', TEST_GAME))
  expect(round.done).toBe(false)
  const before = await dump()
  expect((await finish(round, 1, 'snake-royale')).status).toBe(409)
  // An older runner names no game. That means Snake Royale, so it cannot finish this round either.
  const old: Partial<RoundResults> = { digest: 'old', matches: [], players: [], ratings: [], strikes: [] }
  const sent = await ladder(`/api/ladder/rounds/${round.id}/results`, { method: 'POST', body: JSON.stringify(old) })
  expect(sent.status).toBe(409)
  expect(await dump()).toEqual(before)
})

test('each game has its own daily submissions', async () => {
  const eager = await signIn('eager')
  const send = async (code: string, game?: string) => (await eager('/submissions', { code, game })).status
  for (let i = 0; i < SUBMISSIONS_A_DAY; i++) expect(await send(`// ${i}`)).toBe(200)
  expect(await send('// one too many')).toBe(429)
  expect(await get<Me>(eager('/me'))).toMatchObject({ submissionsLeft: 0, current: expect.any(String) })
  expect(await get<Me>(eager(`/me?game=${TEST_GAME}`))).toMatchObject({ submissionsLeft: SUBMISSIONS_A_DAY, current: null })
  // The same code is fine in another game.
  expect(await send('// 4', TEST_GAME)).toBe(200)
  expect((await get<Me>(eager(`/me?game=${TEST_GAME}`))).submissionsLeft).toBe(SUBMISSIONS_A_DAY - 1)
})

test('a game that is not in the list is refused, and a request cannot add one', async () => {
  const before = await dump()
  const refused = { error: 'There is no game with that name' }
  const paths = ['/me', '/me/strikes', '/leaderboard', '/leaderboard/me', '/climbers', '/rounds/latest', '/players/asha', '/leagues/any', '/colleges']
  for (const path of paths) {
    for (const game of ['chess', '', 'SNAKE-ROYALE']) expect(await get(asha(`${path}?game=${game}`)), `${path} ${game}`).toEqual(refused)
  }
  for (const game of ['chess', '', 7, null, [TEST_GAME]]) {
    expect(await get(asha('/submissions', { code: '// new', game }))).toEqual(refused)
    expect(await get(ladder('/api/ladder/rounds', { method: 'POST', body: JSON.stringify({ key: 'new', game }) }))).toEqual(refused)
  }
  expect(await dump()).toEqual(before)

  // The real site does not know the test game, whatever the request says.
  const ask = (query: string) => site.fetch(new Request(`http://localhost/api/leaderboard?${query}`, { headers: { games: TEST_GAME } }), env)
  expect((await ask('')).status).toBe(200)
  expect((await ask(`game=${TEST_GAME}&games=${TEST_GAME}`)).status).toBe(404)
})

test('the migration keeps every round and its id, and gives the house bots their game', async () => {
  const old = await openPlatform(true, { files: migrations.filter((file) => file < '0005') })
  try {
    const { DB } = old.env
    const add = DB.prepare('INSERT INTO rounds (id, key, season_id, snapshot, digest, opened_at, closed_at) VALUES (?, ?, 1, ?, ?, ?, ?)')
    await DB.batch([
      DB.prepare("INSERT INTO seasons (id, game, starts_at, ends_at) VALUES (1, 'snake-royale', 0, 9)"),
      DB.prepare("INSERT INTO users (login, name, created_at) VALUES ('asha', 'asha', 0)"),
      // Ids with gaps, and one round that is still open.
      add.bind(3, '2026-12-30', '[]', 'abc', 1, 2),
      add.bind(7, '2026-12-31', '[{"id":1}]', null, 3, null),
    ])
    const all = async () => (await DB.prepare('SELECT * FROM rounds ORDER BY id').all()).results
    const before = await all()
    expect(before).toHaveLength(2)
    await migrate(old.env, '0005_rounds_per_game.sql')
    expect(await all()).toEqual(before.map((round) => ({ ...round, game: 'snake-royale' })))

    const { results: users } = await DB.prepare('SELECT name, house, game FROM users ORDER BY id').all()
    expect(users).toEqual([
      { name: 'Wobble', house: 'random', game: 'snake-royale' },
      { name: 'Glutton', house: 'greedy', game: 'snake-royale' },
      { name: 'Surveyor', house: 'flood', game: 'snake-royale' },
      { name: 'Hermit', house: 'hermit', game: 'snake-royale' },
      { name: 'asha', house: null, game: null },
    ])
  } finally {
    await old.close()
  }
})
