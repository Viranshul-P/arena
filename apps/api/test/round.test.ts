import { loadBot } from '@arena/runner'
import { planLadder, playLadder, runLadder, settle, uploadLadder, type LadderApi } from '@arena/runner/ladder'
import { PLACEMENT_MATCHES } from '@arena/rating'
import { runMatch } from '@arena/engine'
import { houseBots, maps, snakeRoyale } from '@arena/snake-royale'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { DAY } from '../src/env.ts'
import { monday } from '../src/tables.ts'
import type { Climber, Leaderboard, Profile, Round, RoundResults } from '../src/types.ts'
import { dump, env, get, ladder, platform, request, session, signIn, type Session } from './helpers.ts'

afterAll(() => platform.close())
const quiet = () => {}
let asha: Session
beforeAll(async () => {
  asha = await signIn('asha')
  await asha('/submissions', { code: loadBot('flood').code + '\n// asha' })
})

test('before the first round the table is empty, not made up', async () => {
  expect(await get(session()('/leaderboard'))).toEqual({ season: null, seasons: [], updatedAt: null, rows: [] })
})

test('the ladder needs its token', async () => {
  for (const Authorization of ['', 'Bearer undefined', 'Bearer wrong']) {
    const init = { method: 'POST', headers: { Authorization }, body: '{"key":"a"}' }
    expect((await request('/api/ladder/rounds', init)).status).toBe(401)
  }
  const none = platform.env.LADDER_TOKEN
  delete env.LADDER_TOKEN
  expect((await request('/api/ladder/rounds', { method: 'POST', headers: { Authorization: 'Bearer undefined' } })).status).toBe(401)
  env.LADDER_TOKEN = none
})

test('a round fills the table, and running it again changes nothing', async () => {
  await runLadder(ladder, 'one', quiet)
  const board = await get<Leaderboard>(session()('/leaderboard'))
  expect(board.rows).toHaveLength(houseBots.length + 1)
  expect(board.rows.find((r) => r.login === 'asha')).toMatchObject({ kind: 'player', played: PLACEMENT_MATCHES })
  expect(board.rows.filter((r) => r.kind === 'house')).toHaveLength(houseBots.length)

  const before = await dump()
  const log: string[] = []
  await runLadder(ladder, 'one', (text) => log.push(text))
  expect(log.at(-1)).toContain('changed nothing')
  expect(await dump()).toEqual(before)
})

test('a profile shows the match history, and its replays are public', async () => {
  const profile = await get<Profile>(session()('/players/ASHA'))
  expect(profile).toMatchObject({ login: 'asha', versions: 1, standing: { played: PLACEMENT_MATCHES } })
  expect(profile.history).toHaveLength(1)
  expect(profile.matches).toHaveLength(12)
  expect(profile.bestWin!.players.find((p) => p.login === 'asha')!.place).toBe(1)
  const replay = await session()(`/matches/${profile.bestWin!.id}`)
  expect(replay.headers.get('Cache-Control')).toContain('immutable')
  expect(await get(replay)).toMatchObject({ format: 1, game: 'snake-royale' })
  expect((await session()('/matches/999999999')).status).toBe(404)
  expect((await session()('/players/nobody')).status).toBe(404)
})

test('edited results are refused before anything is sent', async () => {
  const { round, code } = await planLadder(ladder, 'two')
  const outcomes = await playLadder({ round, code })
  const change = (edit: (o: typeof outcomes) => void) => {
    const copy = structuredClone(outcomes)
    edit(copy)
    return settle(round, copy)
  }
  const replayOf = (o: (typeof outcomes)[number]) => {
    if (o.status !== 'done') throw new Error(o.reason)
    return o.report.replay
  }
  await expect(change((o) => replayOf(o[0]!).result.places.reverse())).rejects.toThrow(/does not match/)
  await expect(change((o) => replayOf(o[0]!).bots.reverse())).rejects.toThrow(/not the match that was planned/)
  await expect(change((o) => (o[0] = o[1]!))).rejects.toThrow(/not the match that was planned/)
  await expect(change((o) => o.pop())).rejects.toThrow(/Expected/)
  // A true match on a map the seed did not choose, or with no map named: every hash is correct.
  const rematch = (setup: ((seed: number) => string) | undefined) =>
    change((o) => {
      const replay = replayOf(o[0]!)
      const silent = replay.bots.map((b) => ({ ...b, act: () => ({ action: null }) }))
      const forged = runMatch({ ...snakeRoyale, setup }, replay.seed, silent).replay
      delete replay.setup
      Object.assign(replay, forged)
    })
  const other = maps.find((m) => m.name !== replayOf(outcomes[0]!).setup)!.name
  await expect(rematch(() => other)).rejects.toThrow(/not the match that was planned/)
  await expect(rematch(undefined)).rejects.toThrow(/not the match that was planned/)
  await expect(
    change((o) => {
      const replay = replayOf(o[0]!)
      replay.actions.pop()
      replay.hashes.pop()
    }),
  ).rejects.toThrow()
  // Round "two" is still open here, on purpose. The next test finds it that way.
})

test('an interrupted round is finished first, and a bot submitted meanwhile waits for the next one', async () => {
  await asha('/submissions', { code: loadBot('greedy').code + '\n// asha v2' })
  const log: string[] = []
  await runLadder(ladder, 'three', (text) => log.push(text))
  expect(log.filter((l) => l.startsWith('Round')).map((l) => l.split(':')[0])).toEqual(['Round two', 'Round three'])
  const entrant = async (key: string) => (await planLadder(ladder, key)).round.entrants.find((e) => e.name === 'asha')!
  const [two, three] = [await entrant('two'), await entrant('three')]
  expect(two.placement).toBe(false)
  expect(three.placement).toBe(true)
  expect(three.version).toBeGreaterThan(two.version)
})

test('an upload that dies halfway can be sent again', async () => {
  const { round, code } = await planLadder(ladder, 'four')
  const outcomes = await playLadder({ round, code })
  let calls = 0
  const flaky: LadderApi = (path, init) => (++calls > 4 ? Promise.reject(new Error('offline')) : ladder(path, init))
  const before = await dump()
  await expect(uploadLadder(flaky, 'four', outcomes)).rejects.toThrow('offline')
  expect(await dump()).toEqual(before)
  // Two uploads at once: the round still counts one time.
  await Promise.all([uploadLadder(ladder, 'four', outcomes), uploadLadder(ladder, 'four', outcomes)])
  const row = (await get<Leaderboard>(session()('/leaderboard'))).rows.find((r) => r.login === 'asha')!
  expect(row.played).toBe((await get<{ n: number }>(playedBy('asha'))).n)
})
const playedBy = async (login: string) =>
  Response.json(
    await env.DB.prepare('SELECT COUNT(*) AS n FROM match_players p JOIN users u ON u.id = p.user_id WHERE u.login = ?').bind(login).first(),
  )

test('different results for a finished round are refused', async () => {
  const round = await get<Round>(ladder('/api/ladder/rounds', { method: 'POST', body: '{"key":"four"}' }))
  const before = await dump()
  const fake: RoundResults = { digest: 'other', matches: [], players: [], ratings: [], strikes: [] }
  const response = await ladder(`/api/ladder/rounds/${round.id}/results`, { method: 'POST', body: JSON.stringify(fake) })
  expect(response.status).toBe(409)
  expect(await dump()).toEqual(before)
})

test('climbers compares with the points before Monday and skips newcomers', async () => {
  expect(new Date(monday(Date.UTC(2026, 11, 22, 15))).toISOString()).toBe('2026-12-21T00:00:00.000Z')
  expect(new Date(monday(Date.UTC(2026, 11, 27, 23))).toISOString()).toBe('2026-12-21T00:00:00.000Z')
  expect(new Date(monday(Date.UTC(2026, 11, 28))).toISOString()).toBe('2026-12-28T00:00:00.000Z')

  expect(await get(session()('/climbers'))).toEqual([])
  const start = monday(Date.now())
  // Pretend rounds one and two happened in the two weeks before this one.
  await env.DB.batch([
    env.DB.prepare('UPDATE history SET closed_at = ?, points = 100 WHERE round_id = 1').bind(start - 10 * DAY),
    env.DB.prepare('UPDATE history SET closed_at = ?, points = 400 WHERE round_id = 2').bind(start - DAY),
    env.DB.prepare('UPDATE history SET points = 450 WHERE round_id > 2'),
  ])
  expect(await get<Climber[]>(session()('/climbers'))).toEqual([{ login: 'asha', name: 'asha', kind: 'player', points: 450, climb: 50 }])
  expect((await get<Climber[]>(session()('/climbers?week=last')))[0]).toMatchObject({ points: 400, climb: 300 })
})

test('a new season starts after the old one ends, with fresh ratings', async () => {
  await env.DB.prepare('UPDATE seasons SET ends_at = 1').run()
  const { round } = await planLadder(ladder, 'five')
  expect(round.season).toBe(2)
  expect(round.entrants.every((e) => e.placement && e.mu === 25)).toBe(true)
})

test('old seasons stay readable, and seasons that do not exist are a 404', async () => {
  const now = await get<Leaderboard>(session()('/leaderboard'))
  expect(now.season!.id).toBe(2)
  expect(now.seasons).toEqual([2, 1])
  expect(await get<Leaderboard>(session()('/leaderboard?season=2'))).toEqual(now)

  const old = await get<Leaderboard>(session()('/leaderboard?season=1'))
  expect(old.season!.id).toBe(1)
  expect(old.seasons).toEqual([2, 1])
  expect(old.rows.find((r) => r.login === 'asha')!.played).toBeGreaterThan(0)

  for (const season of ['3', '0', '-1', 'abc', '1.0', '1%20OR%201', '']) {
    expect((await session()(`/leaderboard?season=${season}`)).status, season).toBe(404)
  }
})
