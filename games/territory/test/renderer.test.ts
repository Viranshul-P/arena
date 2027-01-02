import { createRng, hashState, randInt } from '@arena/engine'
import { expect, test } from 'vitest'
import { drawMatch, OUTRO, SEATS, trailOf, wasCut } from '../src/renderer.ts'
import { SIZE, territory as game, type Direction, type State } from '../src/index.ts'

const MOVES: Direction[] = ['up', 'right', 'down', 'left']
const names = ['Ada', 'Bo', 'Cy', 'Di']

/** A match of random moves that mostly go straight on, so that trails get long. */
function match(seed: number, turns = 200): State[] {
  const rng = createRng(seed)
  const states = [game.init(seed)]
  while (states.length <= turns && !game.result(states.at(-1)!)) {
    const state = states.at(-1)!
    states.push(game.step(state, state.players.map((p) => (randInt(rng, 3) > 0 ? p.direction : MOVES[randInt(rng, 4)]!))))
  }
  return states
}

/** Stands in for a canvas: writes down every call and every property that is set. */
function draw(states: State[], position: number, calm = false) {
  const calls: [name: string, ...args: unknown[]][] = []
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (_, name: string) => (...args: unknown[]) => {
      calls.push([name, ...args])
      return name === 'measureText' ? { width: 3 } : undefined
    },
    set: (_, name: string, value: unknown) => {
      calls.push([`${name}=`, value])
      return true
    },
  })
  drawMatch(ctx as unknown as CanvasRenderingContext2D, states, position, { size: 640, names, calm })
  return calls
}
const count = (calls: unknown[][], name: string) => calls.filter((c) => c[0] === name).length

test('every moment of a match can be drawn, in any order, and gives the same picture each time', () => {
  for (const calm of [false, true]) {
    const states = match(3, 60)
    const before = hashState(states)
    const last = states.length - 1
    const moments = Array.from({ length: (last + OUTRO) * 4 + 1 }, (_, i) => i / 4)
    const forwards = moments.map((p) => JSON.stringify(draw(states, p, calm)))
    const backwards = moments.toReversed().map((p) => JSON.stringify(draw(states, p, calm))).toReversed()
    expect(backwards).toEqual(forwards)
    expect(hashState(states), 'the states are only read').toBe(before)
  }
})

test('nothing impossible is sent to the canvas', () => {
  const states = match(7)
  for (let position = 0; position <= states.length - 1 + OUTRO; position += 0.35) {
    const calls = draw(states, position)
    expect(count(calls, 'save')).toBe(count(calls, 'restore'))
    for (const [name, ...args] of calls) {
      const numbers = args.flat().filter((a) => typeof a === 'number')
      const isFine =
        numbers.every(Number.isFinite) &&
        (name !== 'globalAlpha=' || (numbers[0]! >= 0 && numbers[0]! <= 1)) &&
        // A canvas throws for a negative radius.
        (name !== 'arc' || numbers[2]! >= 0)
      if (!isFine) expect.fail(`${name} ${args.join()} at ${position}`)
    }
  }
})

test('players differ by more than colour, on land and on trails', () => {
  expect(new Set(SEATS.map((s) => s.pattern)).size).toBe(4)
  expect(new Set(SEATS.map((s) => s.dash.join())).size).toBe(4)
})

test('names are shown at the start and then go away', () => {
  const states = match(1, 20)
  const shown = (position: number) => draw(states, position).filter((c) => c[0] === 'fillText').map((c) => c[1])
  expect(shown(0)).toEqual(names)
  expect(shown(10)).toEqual([])
})

test('a trail is drawn in the order it was walked, from the tile the player left home by', () => {
  let longest = 0
  for (let seed = 1; seed <= 10; seed++) {
    const states = match(seed)
    states.forEach((state, index) =>
      state.players.forEach((p, id) => {
        const path = trailOf(states, index, id)
        const tiles = state.trails.join('').split(String(id)).length - 1
        if (tiles === 0) return expect(path).toEqual([])
        expect(path.at(-1)).toEqual({ x: p.x, y: p.y })
        // Every tile of the trail is in it, and it has no jumps.
        expect(new Set(path.slice(1).map((t) => t.y * SIZE + t.x)).size).toBe(tiles)
        path.slice(1).forEach((t, i) => expect(Math.abs(t.x - path[i]!.x) + Math.abs(t.y - path[i]!.y)).toBeLessThanOrEqual(1))
        longest = Math.max(longest, tiles)
      }),
    )
  }
  expect(longest).toBeGreaterThan(8)
})

test('a player who goes out fades away, also after the last turn', () => {
  const states = match(2, 10)
  const end = states.length - 1
  const state = states.at(-1)!
  states.push(game.step(state, [null, ...state.players.slice(1).map((p) => p.direction)]))
  // Only a head that is out has crosses for eyes: four lines that are drawn around the middle of the head.
  const crosses = (position: number) => draw(states, position).filter((c) => c[0] === 'lineTo' && Math.abs(c[1] as number) < 0.8 && Math.abs(c[2] as number) < 0.8).length
  expect([crosses(end), crosses(end + 1), crosses(end + OUTRO), crosses(end + 1 + OUTRO)]).toEqual([0, 4, 4, 0])
  const faded = (age: number) => draw(states, end + 1 + age).some((c) => c[0] === 'globalAlpha=' && c[1] === 1 - age / OUTRO)
  expect([faded(0), faded(3), faded(4.5)]).toEqual([true, true, true])
})

/** Row 5 only. Player 0 is at x = 4, the others are far away or out. */
function row(land: string, trails: string, x: number, direction: Direction, rival?: { x: number; direction: Direction }): State {
  const empty = '.'.repeat(SIZE)
  const rows = (text: string) => Array.from({ length: SIZE }, (_, y) => (y === 5 ? text.padEnd(SIZE, '.') : empty))
  const tiles = (id: number) => land.split(String(id)).length - 1
  const out = { x: 0, y: 0, direction: 'up' as const, land: 0, out: 1 }
  return {
    turn: 10,
    land: rows(land),
    trails: rows(trails),
    players: [
      { x, y: 5, direction, land: tiles(0), out: null },
      { x: rival?.x ?? 20, y: 5, direction: rival?.direction ?? 'right', land: tiles(1), out: null },
      out,
      out,
    ],
  }
}
const land = '.00.................111'
const after = (s: State, ...moves: Direction[]) => game.step(s, [moves[0]!, moves[1] ?? 'right', null, null])

test('a cut is told apart from walking on, coming home and stopping at the edge', () => {
  const outside = row(land, '...00', 4, 'right')
  expect(wasCut(outside, after(outside, 'right'), 0), 'walks on').toBe(false)
  const back = row(land, '...0', 3, 'left')
  expect(wasCut(back, after(back, 'left'), 0), 'comes home').toBe(false)
  const edge = row('000.................111', '', 0, 'left')
  expect(wasCut(edge, after(edge, 'left'), 0), 'stops at the edge').toBe(false)

  const facing = row(land, '...00.1', 4, 'right', { x: 6, direction: 'left' })
  const met = after(facing, 'right', 'left')
  expect([wasCut(facing, met, 0), wasCut(facing, met, 1)], 'heads meet').toEqual([true, true])
  // Leaves home straight into somebody, so there was no trail yet.
  const leaving = row(land, '....1', 2, 'right', { x: 4, direction: 'left' })
  const bumped = after(leaving, 'right', 'left')
  expect(bumped.players[0]).toMatchObject({ x: 2, y: 5 })
  expect(wasCut(leaving, bumped, 0), 'cut on the first step').toBe(true)
  expect(wasCut(facing, facing, 0), 'the end of the match').toBe(false)
})

test('a cut player never flies across the board, and calm drawing has no rings', () => {
  const before = row(land, '...00.1', 4, 'right', { x: 6, direction: 'left' })
  const states = [before, after(before, 'right', 'left')]
  // Heads are moved into place with translate. The first one moves the board.
  const heads = (position: number, calm: boolean) =>
    draw(states, position, calm).filter((c) => c[0] === 'translate').slice(1, 3).map((c) => (c[1] as number) - 0.5)
  expect(heads(0.25, false)).toEqual([4.25, 5.75])
  expect(heads(0.6, false), 'still where they met').toEqual([4.5, 5.5])
  expect(heads(0.9, false), 'at home').toEqual([2, 20])
  expect([heads(0.25, true), heads(0.6, true)]).toEqual([[4, 6], [2, 20]])
  const rings = (calm: boolean) => count(draw(states, 0.75, calm), 'arc') - count(draw(states, 0.25, calm), 'arc')
  expect([rings(false), rings(true)]).toEqual([2, 0])
})
