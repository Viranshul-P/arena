import { loadBot } from '@arena/runner'
import { planLadder, runLadder } from '@arena/runner/ladder'
import { houseBots } from '@arena/snake-royale'
import { afterAll, expect, test } from 'vitest'
import type { LatestRound } from '../src/types.ts'
import { env, get, ladder, platform, session, signIn } from './helpers.ts'

afterAll(() => platform.close())
const latest = () => get<LatestRound>(session()('/rounds/latest'))

test('there is no summary before a round finishes', async () => {
  expect(await latest()).toEqual({ round: null })
})

test('a real ladder round supplies its timestamp, counts and longest replay', async () => {
  const player = await signIn('round-player')
  await player('/submissions', { code: loadBot('flood').code })
  await runLadder(ladder, 'summary-one', () => {})
  const { round } = await latest()
  const stored = await env.DB.prepare('SELECT id, closed_at FROM rounds WHERE key = ?').bind('summary-one')
    .first<{ id: number; closed_at: number }>()
  const { results: matches } = await env.DB.prepare('SELECT id, turns FROM matches WHERE round_id = ? ORDER BY turns DESC, id')
    .bind(stored!.id).all<{ id: number; turns: number }>()
  expect(round).toMatchObject({
    id: stored!.id, at: stored!.closed_at, bots: houseBots.length + 1, matches: matches.length, longest: matches[0],
  })
  // Every bot entered on equal points: a win is not an upset.
  expect(round!.upset).toBeNull()
  expect((await session()(`/matches/${round!.longest!.id}`)).status).toBe(200)
})

test('an open round does not replace the latest completed round', async () => {
  const before = await latest()
  await planLadder(ladder, 'summary-open')
  expect(await latest()).toEqual(before)
})

test('upsets use pre-match points, skip ties and voids, and choose a stable biggest gap', async () => {
  const { results: matches } = await env.DB.prepare('SELECT id FROM matches ORDER BY id LIMIT 3').all<{ id: number }>()
  const ids = matches.map((m) => m.id)
  // Points [0, 100, 200, 300] give rival sums [600, 500, 400, 300].
  for (const id of ids) {
    await env.DB.prepare('UPDATE match_players SET place = seat + 1, rivals = 600 - 100 * seat WHERE match_id = ?').bind(id).run()
  }
  const winner = await env.DB.prepare(
    'SELECT u.login, u.name FROM match_players p JOIN users u ON u.id = p.user_id WHERE p.match_id = ? AND p.seat = 0',
  ).bind(ids[0]).first<{ login: string; name: string }>()
  expect((await latest()).round!.upset).toEqual({ id: ids[0], ...winner, gap: 300 })
  // A tied first place is not a win over every rival.
  await env.DB.prepare('UPDATE match_players SET place = 1 WHERE match_id = ? AND seat = 1').bind(ids[0]).run()
  expect((await latest()).round!.upset!.id).toBe(ids[1])
  // A stronger deficit wins, even though this match is newer.
  await env.DB.prepare('UPDATE match_players SET rivals = 900 WHERE match_id = ? AND seat = 0').bind(ids[2]).run()
  expect((await latest()).round!.upset).toMatchObject({ id: ids[2], gap: 600 })
  await env.DB.prepare('UPDATE matches SET void_reason = ?, turns = 9999 WHERE id = ?').bind('test void', ids[2]).run()
  const summary = (await latest()).round!
  expect(summary.upset!.id).toBe(ids[1])
  expect(summary.longest!.id).not.toBe(ids[2])
  // A tied lowest rating also does not count as the strictly weakest bot.
  await env.DB.prepare('UPDATE match_players SET rivals = 600 WHERE match_id = ? AND seat = 1').bind(ids[1]).run()
  expect((await latest()).round!.upset).toBeNull()
})
