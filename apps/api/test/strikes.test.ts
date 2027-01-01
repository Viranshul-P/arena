import { planLadder, playLadder, settle, uploadLadder } from '@arena/runner/ladder'
import { afterAll, expect, test } from 'vitest'
import type { Strike } from '../src/types.ts'
import { dump, get, ladder, platform, session, signIn } from './helpers.ts'

afterAll(() => platform.close())

test('only the owner can read why their bot got strikes, and a second upload changes nothing', async () => {
  const asha = await signIn('asha')
  const ravi = await signIn('ravi')
  await asha('/submissions', { code: "function act() { throw new Error('<b>secret</b> ' + 'x'.repeat(5000)) }" })
  await ravi('/submissions', { code: "function act() { return 'up' }" })

  const file = await planLadder(ladder, 'one')
  const outcomes = await playLadder(file)
  await uploadLadder(ladder, 'one', outcomes)

  const mine = await get<Strike[]>(asha('/me/strikes'))
  expect(mine.length).toBeGreaterThan(0)
  expect(mine[0]!.reason).toContain('<b>secret</b>')
  expect(mine.every((s) => s.reason.length <= 200)).toBe(true)
  expect(mine.some((s) => s.disqualified)).toBe(true)

  expect((await session()('/me/strikes')).status).toBe(401)
  expect(JSON.stringify(await get(ravi('/me/strikes')))).not.toContain('secret')
  for (const path of ['/players/asha', '/leaderboard', `/matches/${mine[0]!.match}`]) {
    expect(await (await session()(path)).text(), path).not.toContain('secret')
  }

  const before = await dump()
  await uploadLadder(ladder, 'one', outcomes)
  expect(await dump()).toEqual(before)
})

test('made-up strikes are dropped or cut before they are sent', async () => {
  const file = await planLadder(ladder, 'two')
  const outcomes = await playLadder(file)
  const first = outcomes[0]!
  if (first.status !== 'done') throw new Error(first.reason)
  const fake = { turn: 0, player: 0, reason: 'y'.repeat(9000), disqualified: false }
  first.report.strikes = [{ ...fake, player: 9 }, { ...fake, player: 'length' as never }, { ...fake, player: '1' as never }, { ...fake, turn: -1 }, { ...fake, turn: 1e9 }, ...Array(50).fill(fake)]
  const { results } = await settle(file.round, outcomes)
  const kept = results.strikes.filter((s) => s.match === results.matches[0]!.id)
  expect(kept).toHaveLength(3)
  expect(kept.every((s) => s.reason.length === 200)).toBe(true)
})
