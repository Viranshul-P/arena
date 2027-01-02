import { expect, test } from 'vitest'
import { describeDeath, describeResult, matchEvents } from '../src/describe.ts'
import { snakeRoyale, type Cause, type State } from '../src/rules.ts'

const sentences = {
  edge: 'went over the edge',
  wall: 'hit a wall',
  self: 'got tangled up',
  body: 'ran into Glutton',
  head: 'lost a head-on with Glutton',
  disqualified: 'got disqualified after three strikes',
} satisfies Record<Cause, string>

for (const cause of Object.keys(sentences) as Cause[]) {
  test.each(['Pip', 'You'])(`describes ${cause} for %s`, (name) => {
    const by = cause === 'body' || cause === 'head' ? 1 : null
    expect(describeDeath(0, { cause, by, turn: 3 }, [name, 'Glutton'])).toBe(`${name} ${sentences[cause]}`)
  })
}

const names = ['Pip', 'Glutton', 'Starter', 'Hermit']

function makeState(turn: number, deaths: (number | null)[]): State {
  const base = snakeRoyale.init(1)
  return {
    ...base,
    turn,
    snakes: base.snakes.map((s, i) => ({
      ...s,
      body: deaths[i] === null ? s.body : [],
      death: deaths[i] === null ? null : { turn: deaths[i]!, cause: 'wall', by: null },
    })),
  }
}

test('describeResult returns null while match is still running', () => {
  const running = makeState(5, [null, null, 3, 4])
  expect(describeResult(running, names)).toBeNull()
})

test('describeResult names the sole winner or a tie', () => {
  const won = makeState(10, [null, 4, 6, 10])
  expect(describeResult(won, names)).toBe('Pip won')

  const twoTie = makeState(10, [10, 10, 5, 6])
  expect(describeResult(twoTie, names)).toBe('Tie between Pip and Glutton')

  const threeTie = makeState(10, [10, 10, 10, 4])
  expect(describeResult(threeTie, names)).toBe('Tie between Pip, Glutton and Starter')
})

test('matchEvents records falling floor, deaths, and result without quiet turns', () => {
  const s0 = makeState(0, [null, null, null, null])
  expect(matchEvents([s0], names)).toEqual([])

  const s1 = makeState(1, [null, null, null, null])
  const s2 = makeState(2, [null, null, 2, null])
  const s3Base = makeState(3, [null, null, 2, null])
  const s3: State = { ...s3Base, safe: { ...s3Base.safe, minX: s3Base.safe.minX + 1 } }
  const s4: State = { ...makeState(4, [null, 4, 2, 4]), safe: s3.safe }

  expect(matchEvents([s0, s1, s2, s3, s4], names)).toEqual([
    { turn: 2, text: 'Starter hit a wall', alive: 3 },
    { turn: 3, text: 'The floor fell', alive: 3 },
    { turn: 4, text: 'Glutton hit a wall', alive: 1 },
    { turn: 4, text: 'Hermit hit a wall', alive: 1 },
    { turn: 4, text: 'Pip won', alive: 1 },
  ])
})
