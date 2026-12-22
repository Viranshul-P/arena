import { playReplay, type Replay } from '@arena/engine'
import { snakeRoyale } from '@arena/snake-royale'
import { afterAll, expect, test } from 'vitest'
import { createHost, loadBot } from '../src/index.ts'

const host = createHost()
afterAll(() => host.close())
const request = (seed: number, first = loadBot('starter')) => ({
  game: 'snake-royale',
  seed,
  bots: [first, loadBot('random'), loadBot('greedy'), loadBot('flood')],
})

test('the same match always gives the same hashes', async () => {
  const other = createHost()
  const [a, b] = await Promise.all([host.run(request(1)), other.run(request(1))])
  other.close()
  if (a.status !== 'done') throw new Error(a.reason)
  expect(a).toEqual(b)
  // If this changes, old replays stop working. Bump the game's version when that is intended.
  expect(a.report.replay.hashes.at(-1)).toMatchInlineSnapshot(`"ef9ff8575c23084c"`)
  expect(playReplay(snakeRoyale, a.report.replay as Replay<'up'>)).toHaveLength(a.report.replay.actions.length + 1)
})

test('a bot that never returns is disqualified, and the match still finishes', async () => {
  const outcome = await host.run(request(2, { name: 'Loop', code: 'function act() { while (true); }' }))
  if (outcome.status !== 'done') throw new Error(outcome.reason)
  expect(outcome.report.strikes.filter((s) => s.player === 0).map((s) => s.disqualified)).toEqual([false, false, true])
  expect(outcome.report.replay.result.places[0]).toBe(4)
})

test('a bot that stalls without ticking voids the match, is named, and the next match works', async () => {
  const strict = createHost(1500)
  const stall = 'function act() { for (;;) "a".repeat(5e6).indexOf("b") }'
  const seats = request(3)
  seats.bots[2] = { name: 'Stall', code: stall }
  expect(await strict.run(seats)).toMatchObject({ status: 'void', player: 2 })
  expect(await strict.run(request(3))).toMatchObject({ status: 'done' })
  strict.close()
})
