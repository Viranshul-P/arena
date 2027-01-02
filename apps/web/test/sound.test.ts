import { describe, expect, test } from 'vitest'
import { createRng } from '@arena/engine'
import type { State } from '@arena/snake-royale'
import { soundEvents } from '../src/sound'

function makeState(overrides?: Partial<State>): State {
  return {
    turn: 0,
    rng: createRng(1),
    map: 'open',
    width: 12,
    height: 12,
    walls: [],
    safe: { minX: 0, minY: 0, maxX: 11, maxY: 11 },
    nextSafe: { minX: 1, minY: 1, maxX: 10, maxY: 10 },
    food: [],
    snakes: [
      { body: [{ x: 1, y: 1 }], direction: 'right', length: 3, kills: 0, death: null },
      { body: [{ x: 5, y: 5 }], direction: 'left', length: 3, kills: 0, death: null },
    ],
    ...overrides,
  }
}

describe('soundEvents', () => {
  test('returns no cues when nothing notable changed', () => {
    const a = makeState({ turn: 1 })
    const b = makeState({ turn: 2 })
    expect(soundEvents(a, b)).toEqual([])
  })

  test('detects eating, knockout, and shrinking floor', () => {
    const before = makeState({ turn: 19 })
    const after = makeState({
      turn: 20,
      safe: { minX: 1, minY: 1, maxX: 10, maxY: 10 },
      snakes: [
        { body: [{ x: 2, y: 1 }], direction: 'right', length: 4, kills: 1, death: null },
        {
          body: [],
          direction: 'left',
          length: 3,
          kills: 0,
          death: { turn: 20, cause: 'head', by: 0 },
        },
      ],
    })
    expect(soundEvents(before, after)).toEqual(['eat', 'ko', 'shrink'])
  })

  test('does not repeat knockout for already-dead snake', () => {
    const dead = { turn: 5, cause: 'edge' as const, by: null }
    const before = makeState({
      snakes: [
        { body: [{ x: 1, y: 1 }], direction: 'right', length: 3, kills: 0, death: null },
        { body: [], direction: 'left', length: 3, kills: 0, death: dead },
      ],
    })
    const after = makeState({
      snakes: [
        { body: [{ x: 2, y: 1 }], direction: 'right', length: 3, kills: 0, death: null },
        { body: [], direction: 'left', length: 3, kills: 0, death: dead },
      ],
    })
    expect(soundEvents(before, after)).toEqual([])
  })
})
