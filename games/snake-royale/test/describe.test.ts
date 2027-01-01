import { expect, test } from 'vitest'
import { describeDeath } from '../src/describe.ts'
import type { Cause } from '../src/rules.ts'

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
