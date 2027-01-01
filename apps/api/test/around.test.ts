import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Leaderboard, Row } from '../src/types.ts'
import { env, get, platform, session, signIn, type Session } from './helpers.ts'

afterAll(() => platform.close())

const players: Record<string, Session> = {}

// 130 players. Player n has 1000 - n points, except 104 to 106, who are level.
beforeAll(async () => {
  for (const n of [50, 101, 106, 130]) players[n] = await signIn(`p${n}`)
  const rows = []
  for (let n = 1; n <= 130; n++) {
    rows.push(
      env.DB.prepare("INSERT INTO users (login, name, created_at) VALUES (?, ?, 0) ON CONFLICT (login) DO NOTHING").bind(`p${n}`, `P${n}`),
    )
  }
  await env.DB.batch(rows)
  await env.DB.prepare('DELETE FROM ratings').run()
  await env.DB.prepare("INSERT OR IGNORE INTO seasons (id, game, starts_at, ends_at) VALUES (1, 'snake-royale', 0, 9999999999999)").run()
  const ratings = []
  for (let n = 1; n <= 130; n++) {
    const points = n >= 104 && n <= 106 ? 896 : 1000 - n
    ratings.push(
      env.DB.prepare(
        'INSERT INTO ratings (season_id, user_id, version_id, mu, sigma, points, played, wins) SELECT 1, id, 0, 25, 8, ?, 1, 0 FROM users WHERE login = ?',
      ).bind(points, `p${n}`),
    )
  }
  await env.DB.batch(ratings)
})

const mine = (n: number) => get<Row[]>(players[n]!('/leaderboard/me'))
const logins = (rows: Row[]) => rows.map((r) => r.login)
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `p${from + i}`)

test('a player inside the top 100 gets nothing extra', async () => {
  expect(await mine(50)).toEqual([])
})

test('just outside, rows already in the table are not repeated', async () => {
  expect(logins(await mine(101))).toEqual(['p101', 'p102', 'p103', 'p106', 'p104', 'p105'])
})

test('further down there are five on each side, and equal points share a rank', async () => {
  const rows = await mine(106)
  // p106 signed in early, so among equals it comes first, as in the table.
  expect(logins(rows)).toEqual(['p101', 'p102', 'p103', 'p106', 'p104', 'p105', 'p107', 'p108', 'p109'])
  const table = await get<Leaderboard>(session()('/leaderboard'))
  expect(table.rows.at(-1)!.rank).toBe(100)
  expect(rows.map((r) => r.rank)).toEqual([101, 102, 103, 104, 104, 104, 107, 108, 109])
})

test('last on the ladder has nobody below', async () => {
  const rows = await mine(130)
  expect(logins(rows)).toEqual(range(125, 130))
  expect(rows.at(-1)!.rank).toBe(130)
})

test('signed out is refused, and the shared ladder stays the same for everyone', async () => {
  expect((await session()('/leaderboard/me')).status).toBe(401)
  expect((await players[130]!('/leaderboard/me')).headers.get('Cache-Control')).toBe('private, no-store')
  expect(await (await players[130]!('/leaderboard')).text()).toBe(await (await session()('/leaderboard')).text())
})
