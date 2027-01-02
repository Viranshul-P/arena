import { createRng, hashState, randInt } from '@arena/engine'
import { expect, test } from 'vitest'
import { HOMES, MAX_TURNS, SIZE, territory as game, type Direction, type Player, type Point, type State } from '../src/index.ts'

const MOVES: Direction[] = ['up', 'right', 'down', 'left']
type Box = [x: number, y: number, width: number, height: number]
interface Seat extends Point {
  direction: Direction
  /** Rectangles of land and trail. */
  land: Box[]
  trail?: Box[]
}

/** A board with the given players. Unlisted seats are already out. */
function board(seats: Seat[], turn = 10): State {
  const draw = (boxes: (seat: Seat) => Box[]) =>
    Array.from({ length: SIZE }, (_, y) =>
      Array.from({ length: SIZE }, (_, x) => {
        const id = seats.findIndex((s) => boxes(s).some(([left, top, w, h]) => x >= left && x < left + w && y >= top && y < top + h))
        return id === -1 ? '.' : String(id)
      }).join(''),
    )
  const land = draw((s) => s.land)
  const players = Array.from({ length: 4 }, (_, id): Player => {
    const { x, y, direction } = seats[id] ?? { ...HOMES[id]!, direction: 'up' }
    return { x, y, direction, land: count(land, id), out: seats[id] ? null : 1 }
  })
  return { turn, land, trails: draw((s) => s.trail ?? []), players }
}
const count = (rows: string[], id: number) => rows.join('').split(String(id)).length - 1
const spot = ({ players }: State, id: number) => [players[id]!.x, players[id]!.y]
const play = (state: State, ...moves: (Direction | null)[]) => game.step(state, [...moves, null, null, null, null].slice(0, 4))

/** Two players who are far away from everything, so that a match with fewer seats goes on. */
const quiet = (x: number, y: number): Seat => ({ x, y, direction: 'right', land: [[x, y, 3, 1]] })
/** Stands at (4, 2) with the trail (2, 1), (3, 1), (4, 1), (4, 2). One step down and one left brings it home. */
const almostHome: Seat = { x: 4, y: 2, direction: 'down', land: [[1, 2, 2, 3]], trail: [[2, 1, 3, 1], [4, 2, 1, 1]] }

/** The board a quarter turn clockwise, with the same player in every seat. */
const turned = ({ x, y }: Point) => ({ x: SIZE - 1 - y, y: x })
const turnedMove = (d: Direction) => MOVES[(MOVES.indexOf(d) + 1) % 4]!
function quarterTurn(s: State): State {
  const rows = (from: string[]) =>
    Array.from({ length: SIZE }, (_, y) => Array.from({ length: SIZE }, (_, x) => from[SIZE - 1 - x]![y]).join(''))
  return {
    ...s,
    land: rows(s.land),
    trails: rows(s.trails),
    players: s.players.map((p) => ({ ...p, ...turned(p), direction: turnedMove(p.direction) })),
  }
}

test('the four homes are the same after a quarter turn of the board', () => {
  HOMES.forEach((home, i) => {
    expect({ ...turned(home), direction: turnedMove(home.direction) }).toEqual(HOMES[(i + 1) % 4])
  })
  const seats = [0, 1, 2, 3].map(() => new Set<string>())
  for (let seed = 1; seed <= 60; seed++) {
    const { players, land } = game.init(seed)
    players.forEach((p, id) => {
      seats[id]!.add(`${p.x},${p.y}`)
      expect(count(land, id)).toBe(9)
      for (const row of land.slice(p.y - 1, p.y + 2)) expect(row.slice(p.x - 1, p.x + 2)).toBe(String(id).repeat(3))
    })
  }
  expect(seats.map((s) => s.size), 'every seat can get every home').toEqual([4, 4, 4, 4])
})

test('the rules treat all four sides the same: turned moves on a turned board give the turned result', () => {
  let claims = 0
  for (let seed = 1; seed <= 40; seed++) {
    const rng = createRng(seed)
    let state = game.init(seed)
    for (let i = 0; i < 60; i++) {
      const moves = state.players.map(() => MOVES[randInt(rng, 4)]!)
      const next = game.step(state, moves)
      // The way home after a cut has a fixed order of tiles, so only positions after it may differ.
      const jumped = next.players.some((p, id) => Math.abs(p.x - state.players[id]!.x) + Math.abs(p.y - state.players[id]!.y) !== 1)
      if (jumped) break
      expect(game.step(quarterTurn(state), moves.map(turnedMove))).toEqual(quarterTurn(next))
      if (next.players.some((p, id) => p.land > state.players[id]!.land)) claims++
      state = next
    }
  }
  expect(claims).toBeGreaterThan(20)
})

test('leaving home draws a trail, reversing is ignored, and the old state does not change', () => {
  const s = board([{ x: 5, y: 5, direction: 'right', land: [[4, 4, 2, 2]] }, quiet(20, 20)])
  const before = hashState(s)
  const next = play(play(s, 'right', 'right'), 'left', 'right')
  expect(spot(next, 0)).toEqual([7, 5])
  expect(next.trails[5]).toBe('......00'.padEnd(SIZE, '.'))
  expect(next.players[0]!.land).toBe(4)
  expect(hashState(s)).toBe(before)
})

test('coming home claims the trail and everything it closes in, also land of a rival', () => {
  // Home is the left column. The trail goes around (2, 2), (3, 2), (2, 3) and (3, 3).
  const s = board([
    { x: 2, y: 4, direction: 'left', land: [[1, 1, 1, 4]], trail: [[2, 1, 3, 1], [4, 2, 1, 2], [2, 4, 3, 1]] },
    { x: 20, y: 20, direction: 'right', land: [[3, 3, 1, 1], [20, 20, 3, 1]] },
  ])
  const next = play(s, 'left', 'right')
  expect(next.land.slice(0, 6).map((row) => row.slice(0, 6))).toEqual(['......', '.0000.', '.0000.', '.0000.', '.0000.', '......'])
  expect(next.players.map((p) => p.land)).toEqual([16, 3, 0, 0])
  expect(count(next.trails, 0)).toBe(0)
})

test('the edge of the board does not close anything in', () => {
  // The trail cuts the corner (0, 0) off from the rest of the board.
  const s = board([{ x: 0, y: 2, direction: 'down', land: [[0, 3, 3, 1]], trail: [[2, 0, 1, 3], [0, 2, 2, 1]] }, quiet(20, 20)])
  const next = play(s, 'down', 'right')
  expect(next.land[0]!.slice(0, 3)).toBe('..0')
  expect(next.land[1]!.slice(0, 3)).toBe('..0')
  expect(next.players[0]!.land).toBe(8)
})

test('a trail is cut by a rival, by its owner, and by walking off the board', () => {
  const trail: Seat = { x: 8, y: 5, direction: 'right', land: [[4, 5, 1, 1]], trail: [[5, 5, 4, 1]] }
  const rival: Seat = { x: 6, y: 4, direction: 'down', land: [[6, 1, 1, 1]], trail: [[6, 2, 1, 3]] }
  const byRival = play(board([trail, rival]), 'right', 'down')
  expect([spot(byRival, 0), count(byRival.trails, 0)]).toEqual([[4, 5], 0])
  expect([spot(byRival, 1), count(byRival.trails, 1)], 'the rival goes on').toEqual([[6, 5], 4])

  const loop: Seat = { x: 6, y: 6, direction: 'up', land: [[4, 5, 1, 1]], trail: [[5, 5, 3, 1], [6, 6, 2, 1]] }
  const byOwner = play(board([loop, quiet(20, 20)]), 'up', 'right')
  expect([spot(byOwner, 0), count(byOwner.trails, 0), byOwner.players[0]!.land]).toEqual([[4, 5], 0, 1])

  const edge: Seat = { x: 31, y: 5, direction: 'right', land: [[28, 5, 1, 1]], trail: [[29, 5, 3, 1]] }
  const byEdge = play(board([edge, quiet(20, 20)]), 'right', 'right')
  expect([spot(byEdge, 0), count(byEdge.trails, 0), byEdge.players[0]!.out]).toEqual([[28, 5], 0, null])

  const atHome = board([{ x: 31, y: 5, direction: 'right', land: [[29, 5, 3, 1]] }, quiet(20, 20)])
  expect(spot(play(atHome, 'right', 'right'), 0), 'at home the edge only stops you').toEqual([31, 5])
})

test('a player who is cut on the turn they get home claims nothing', () => {
  const rival: Seat = { x: 3, y: 0, direction: 'down', land: [[3, 0, 1, 1], [20, 0, 1, 1]] }
  const s = board([{ ...almostHome, x: 3, y: 2, direction: 'left', trail: [[2, 1, 3, 1], [3, 2, 2, 1]] }, rival])
  expect(play(s, 'left', 'left').players[0]!.land, 'without the cut').toBe(11)
  const next = play(s, 'left', 'down')
  expect(next.players[0]!.land).toBe(6)
  expect([spot(next, 0), count(next.trails, 0)]).toEqual([[2, 2], 0])
})

test('heads that meet are both cut, but on your own land only the visitor is', () => {
  const left: Seat = { x: 4, y: 5, direction: 'right', land: [[2, 5, 2, 1]], trail: [[4, 5, 1, 1]] }
  const right = (x: number): Seat => ({ x, y: 5, direction: 'left', land: [[10, 5, 2, 1]], trail: [[x, 5, 10 - x, 1]] })
  const meet = play(board([left, right(6)]), 'right', 'left')
  expect([spot(meet, 0), spot(meet, 1)]).toEqual([[3, 5], [10, 5]])
  const swap = play(board([left, right(5)]), 'right', 'left')
  expect([spot(swap, 0), spot(swap, 1)], 'passing each other').toEqual([[3, 5], [10, 5]])

  const owner: Seat = { x: 4, y: 5, direction: 'right', land: [[3, 5, 3, 1]] }
  const visit = play(board([owner, right(6)]), 'right', 'left')
  expect([spot(visit, 0), spot(visit, 1)]).toEqual([[5, 5], [10, 5]])

  const back: Seat = { x: 6, y: 5, direction: 'left', land: [[5, 5, 1, 1]], trail: [[6, 5, 1, 1]] }
  const visitor: Seat = { x: 4, y: 5, direction: 'right', land: [[2, 5, 2, 1]], trail: [[4, 5, 1, 1]] }
  const arrive = play(board([back, visitor]), 'left', 'right')
  expect(arrive.players.slice(0, 2).map((p) => p.land), 'the owner still claims the trail').toEqual([2, 2])
  expect([spot(arrive, 0), spot(arrive, 1)]).toEqual([[5, 5], [3, 5]])
})

test('two loops closed on the same turn: both get their trail, and a tile inside both keeps its owner', () => {
  /** A square ring, one step before it closes at the bottom left corner. */
  const ring = (x: number, y: number, size: number): Seat => {
    const end = size - 1
    return {
      x: x + 1, y: y + end, direction: 'left', land: [[x, y + end, 1, 1]],
      trail: [[x, y, size, 1], [x, y + 1, 1, end - 1], [x + end, y + 1, 1, end], [x + 1, y + end, end - 1, 1]],
    }
  }
  const s = board([ring(1, 1, 7), ring(2, 2, 5), { ...quiet(20, 20), land: [[4, 4, 1, 1], [20, 20, 3, 1]] }])
  const next = play(s, 'left', 'left', 'right')
  // Player 1's old home is inside player 0's ring only, so it changes hands.
  expect(next.land.slice(1, 8).map((row) => row.slice(1, 8))).toEqual([
    '0000000',
    '0111110',
    '01...10',
    '01.2.10',
    '01...10',
    '0011110',
    '0000000',
  ])
  expect(next.players.map((p) => [p.land, p.out])).toEqual([[25, null], [15, null], [4, null], [0, 1]])
})

test.each([
  ['the lowest y wins', [[5, 3, 1, 1], [3, 5, 1, 1], [7, 5, 1, 1]], [5, 3]],
  ['then the lowest x', [[7, 5, 1, 1], [3, 5, 1, 1], [5, 7, 1, 1]], [3, 5]],
  ['but a nearer tile beats both', [[5, 3, 1, 1], [5, 6, 1, 1]], [5, 6]],
] as [string, Box[], number[]][])('the way home: %s', (_name, land, home) => {
  const me: Seat = { x: 4, y: 5, direction: 'right', land, trail: [[4, 5, 1, 1]] }
  const other: Seat = { x: 6, y: 5, direction: 'left', land: [[20, 20, 1, 1]], trail: [[6, 5, 1, 1]] }
  expect(spot(play(board([me, other]), 'right', 'left'), 0)).toEqual(home)
})

test('the way home skips a tile where a rival stands, unless there is no other', () => {
  const me = (land: Box[]): Seat => ({ x: 0, y: 5, direction: 'left', land, trail: [[0, 5, 1, 1]] })
  const rival: Seat = { x: 0, y: 2, direction: 'down', land: [[20, 20, 1, 1]], trail: [[0, 2, 1, 1]] }
  const other = play(board([me([[0, 3, 1, 1], [0, 9, 1, 1]]), rival]), 'left', 'down')
  expect([spot(other, 0), spot(other, 1)]).toEqual([[0, 9], [0, 3]])
  const only = play(board([me([[0, 3, 1, 1]]), rival]), 'left', 'down')
  expect([spot(only, 0), spot(only, 1)], 'nobody is cut by it').toEqual([[0, 3], [0, 3]])
  expect(count(only.trails, 1)).toBe(2)
})

test('losing your last land puts you out at once, even with a trail outside', () => {
  const s = board([
    { ...almostHome, x: 2, y: 4, direction: 'left', land: [[1, 1, 1, 4]], trail: [[2, 1, 3, 1], [4, 2, 1, 2], [2, 4, 3, 1]] },
    { x: 10, y: 3, direction: 'right', land: [[3, 3, 1, 1]], trail: [[5, 3, 6, 1]] },
    quiet(20, 20),
  ])
  const next = play(s, 'left', 'right', 'right')
  expect(next.players[1]).toMatchObject({ land: 0, out: 11 })
  expect(count(next.trails, 1)).toBe(0)
  expect(game.observe(next, 1)).toBeNull()
  expect(game.result(next)).toBeNull()
})

test('a player whose tile is taken under them stands on a trail from then on', () => {
  const s = board([
    { x: 2, y: 4, direction: 'left', land: [[1, 1, 1, 4]], trail: [[2, 1, 3, 1], [4, 2, 1, 2], [2, 4, 3, 1]] },
    { x: 2, y: 3, direction: 'right', land: [[2, 2, 2, 2], [20, 20, 1, 1]] },
  ])
  const next = play(s, 'left', 'right')
  expect(next.players[1]).toMatchObject({ x: 3, y: 3, land: 1, out: null })
  expect(next.trails[3]![3]).toBe('1')
})

test('a disqualified player leaves the board, and their land is free again', () => {
  const next = play(board([almostHome, quiet(20, 20), quiet(10, 20)]), null, 'right', 'right')
  expect(next.players[0]).toMatchObject({ land: 0, out: 11 })
  expect(count(next.land, 0) + count(next.trails, 0)).toBe(0)
})

test('places: most land, then the latest exit, and equal is shared', () => {
  const end = (turn: number, ...players: [land: number, out: number | null][]) => {
    const s = game.init(1)
    return game.result({ ...s, turn, players: s.players.map((p, i) => ({ ...p, land: players[i]![0], out: players[i]![1] })) })
  }
  expect(end(50, [9, null], [9, null], [0, 4], [0, 4])).toBeNull()
  expect(end(MAX_TURNS, [30, null], [40, null], [40, null], [0, 199])?.places).toEqual([3, 1, 1, 4])
  expect(end(50, [1, null], [0, 20], [0, 20], [0, 9])?.places, 'out on the same turn').toEqual([1, 2, 2, 4])
  expect(end(50, [0, 50], [0, 50], [0, 20], [0, 9])?.places, 'the last two go out together').toEqual([1, 1, 3, 4])
})

test('random moves keep the board in order', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const rng = createRng(seed)
    let state = game.init(seed)
    while (!game.result(state)) {
      state = game.step(state, state.players.map(() => MOVES[randInt(rng, 4)]!))
      expect([...state.land, ...state.trails].every((row) => /^[.0-3]{32}$/.test(row))).toBe(true)
      state.players.forEach((p, id) => {
        expect(p.land).toBe(count(state.land, id))
        expect(p.out === null).toBe(p.land > 0)
        if (p.out !== null) expect(count(state.trails, id)).toBe(0)
        else expect([state.land[p.y]![p.x], state.trails[p.y]![p.x]], 'at home or on a trail').toContain(String(id))
      })
      const trails = state.trails.join('')
      expect([...state.land.join('')].some((owner, i) => owner !== '.' && owner === trails[i]), 'a trail on its own land').toBe(false)
    }
  }
})

test('what a bot sees is small', () => {
  const seen = JSON.stringify(game.observe(game.init(1), 0))
  expect(seen.length).toBeLessThan(3000)
  expect(JSON.parse(seen)).toMatchObject({ turn: 0, turnsLeft: MAX_TURNS, you: 0, players: [{ out: false, land: 9 }, {}, {}, {}] })
})
