import { expect, test } from 'vitest'
import { canonical, createRng, hashState, parseReplay, playReplay, randInt, runMatch, type Bot, type Game } from '../src/index.ts'

interface State {
  turn: number
  out: boolean[]
  total: number
}

/** Toy game: say a number each turn for five turns. */
const counting: Game<State, number, { turn: number }> = {
  id: 'counting',
  version: '1',
  players: 2,
  init: (seed) => ({ turn: 0, out: [false, false], total: seed }),
  observe: (s, p) => (s.out[p] ? null : { turn: s.turn }),
  validate: (_s, _p, a) => (typeof a === 'number' && Number.isInteger(a) ? a : null),
  fallback: () => 0,
  step: (s, actions) => ({
    turn: s.turn + 1,
    out: s.out.map((o, p) => o || actions[p] === null),
    total: actions.reduce<number>((sum, a) => sum + (a ?? 0), s.total),
  }),
  result: (s) => (s.turn >= 5 ? { places: s.out.map((o) => (o ? 2 : 1)) } : null),
}
const bot = (act: Bot['act']): Bot => ({ name: 'bot', hash: 'x', act })
const good = bot(() => ({ action: 2 }))

test('the seeded generator never changes its sequence', () => {
  const rng = createRng(42)
  expect(Array.from({ length: 6 }, () => randInt(rng, 1000))).toMatchInlineSnapshot(`
    [
      956,
      290,
      704,
      805,
      978,
      747,
    ]
  `)
})

test('state hashes ignore key order, notice changes and reject fractions', () => {
  expect(hashState({ a: 1, b: [2] })).toBe(hashState({ b: [2], a: 1 }))
  expect(hashState({ a: 1 })).not.toBe(hashState({ a: 2 }))
  expect(() => canonical({ a: 0.5 })).toThrow(/integers/)
})

test('a replay plays back to the same states, and tampering is caught', () => {
  const { replay } = runMatch(counting, 7, [good, good])
  expect(playReplay(counting, replay)).toHaveLength(6)
  const text = JSON.stringify(replay)
  expect(playReplay(counting, parseReplay(text, counting) as typeof replay)).toHaveLength(6)
  expect(() => playReplay(counting, { ...replay, actions: replay.actions.with(2, [2, 3]) })).toThrow(/turn 3/)
  expect(() => playReplay(counting, { ...replay, result: { places: [2, 1] } })).toThrow(/result/)
  expect(() => parseReplay('{"format":1}', counting)).toThrow(/not an Arena replay/)
  expect(() => parseReplay('null', counting)).toThrow(/not an Arena replay/)
})

test('a setup value is recorded, handed back to init, and checked', () => {
  const picked: Game<State, number, { turn: number }> = {
    ...counting,
    setup: () => 'ten',
    init: (seed, setup) => {
      if (setup !== 'ten') throw new Error('unknown setup')
      return counting.init(seed + 10)
    },
  }
  const { replay } = runMatch(picked, 7, [good, good])
  expect(replay.setup).toBe('ten')
  expect(playReplay(picked, parseReplay(JSON.stringify(replay), picked) as typeof replay)).toHaveLength(6)
  expect(() => playReplay(picked, { ...replay, setup: 'eleven' })).toThrow(/unknown setup/)
  expect(() => playReplay(counting, replay)).toThrow(/does not use one/)
  for (const setup of [null, 10, true, [], {}, 'x'.repeat(101)]) {
    expect(() => parseReplay(JSON.stringify({ ...replay, setup }), picked), JSON.stringify(setup)).toThrow(/not an Arena replay/)
  }
  expect(runMatch(counting, 7, [good, good]).replay).not.toHaveProperty('setup')
})

test('bad replies get a safe move, and the third strike disqualifies', () => {
  let asked = 0
  const broken = bot(() => (asked++ === 0 ? { error: 'boom' } : { action: 'nope' }))
  const { replay, strikes } = runMatch(counting, 0, [good, broken])
  expect(replay.actions.map((a) => a[1])).toEqual([0, 0, null, null, null])
  expect(strikes.map((s) => [s.turn, s.reason, s.disqualified])).toEqual([
    [0, 'boom', false],
    [1, 'act() returned "nope", which is not a move', false],
    [2, 'act() returned "nope", which is not a move', true],
  ])
  expect(asked).toBe(3)
  expect(replay.result.places).toEqual([1, 2])
})
