import { createRng, hashState, randInt } from '@arena/engine'
import { expect, test } from 'vitest'
import { inside, maps, snakeRoyale as game, type Direction, type Point, type State } from '../src/index.ts'

const line = (x: number, y: number, length: number, dx: number, dy = 0): Point[] =>
  Array.from({ length }, (_, i) => ({ x: x + i * dx, y: y + i * dy }))

/** A quiet board with the given snakes. Unlisted seats are already dead. */
function board(snakes: { body: Point[]; direction: Direction }[], patch: Partial<State> = {}): State {
  const base = game.init(1)
  return {
    ...base,
    walls: [],
    food: [],
    snakes: base.snakes.map((s, i) => {
      const given = snakes[i]
      if (!given) return { ...s, body: [], death: { turn: 0, cause: 'wall', by: null } }
      return { ...s, ...given, length: given.body.length, kills: 0, death: null }
    }),
    ...patch,
  }
}
const deaths = (s: State) => s.snakes.map((snake) => snake.death?.turn === s.turn && [snake.death.cause, snake.death.by])

test.each(maps)('map $name is playable', (map) => {
  expect(map.spawns).toHaveLength(game.players)
  const cells = [...map.walls]
  for (const { head, direction } of map.spawns) {
    const [dx, dy] = { up: [0, 1], down: [0, -1], left: [1, 0], right: [-1, 0] }[direction] as [number, number]
    cells.push(...line(head.x, head.y, 3, dx, dy))
  }
  expect(new Set(cells.map((c) => `${c.x},${c.y}`)).size, 'spawns overlap a wall or each other').toBe(cells.length)
  expect(cells.every((c) => c.x >= 0 && c.y >= 0 && c.x < map.width && c.y < map.height)).toBe(true)
})

test('eating grows a snake by one and moving does not change the old state', () => {
  const s = board([
    { body: line(5, 5, 3, -1), direction: 'right' },
    { body: line(1, 12, 3, 1), direction: 'left' },
  ], { food: [{ x: 6, y: 5 }] })
  const before = hashState(s)
  const next = game.step(s, ['right', 'up', null, null])
  expect(next.snakes[0]!.body).toEqual(line(6, 5, 4, -1))
  expect(next.snakes[1]!.length).toBe(3)
  expect(hashState(s)).toBe(before)
})

test('reversing is ignored', () => {
  const s = board([{ body: line(5, 5, 3, -1), direction: 'right' }])
  expect(game.step(s, ['left', null, null, null]).snakes[0]!.body[0]).toEqual({ x: 6, y: 5 })
})

test('edge, wall, self and body all kill', () => {
  const s = board(
    [
      { body: line(0, 3, 3, 1), direction: 'left' },
      { body: line(5, 5, 3, -1), direction: 'right' },
      { body: [{ x: 9, y: 9 }, { x: 9, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 9 }, { x: 10, y: 8 }], direction: 'up' },
      { body: line(2, 4, 3, 0, 1), direction: 'up' },
    ],
    { walls: [{ x: 6, y: 5 }] },
  )
  expect(deaths(game.step(s, ['left', 'right', 'right', 'up']))).toEqual([
    ['edge', null],
    ['wall', null],
    ['self', null],
    false, // snake 0 moved off this tile in the same turn
  ])
  const t = board([
    { body: line(5, 5, 3, -1), direction: 'right' },
    { body: line(6, 3, 4, 0, 1).reverse(), direction: 'down' },
  ])
  const after = game.step(t, ['right', 'down', null, null])
  expect(deaths(after).slice(0, 2)).toEqual([['body', 1], false])
  expect(after.snakes[1]!.kills).toBe(1)
})

test('head-on: longer wins, equal lengths both die, even when swapping tiles', () => {
  const duel = (a: number, b: number, gap: number) =>
    deaths(
      game.step(
        board([
          { body: line(6, 5, a, -1), direction: 'right' },
          { body: line(6 + gap, 5, b, 1), direction: 'left' },
        ]),
        ['right', 'left', null, null],
      ),
    ).slice(0, 2)
  expect(duel(4, 3, 2)).toEqual([false, ['head', 0]])
  expect(duel(3, 3, 2)).toEqual([['head', 1], ['head', 0]])
  expect(duel(5, 3, 1)).toEqual([['body', 1], ['body', 0]])
})

test('a dead snake turns into food', () => {
  const s = board([{ body: line(5, 5, 5, -1), direction: 'right' }], { walls: [{ x: 6, y: 5 }] })
  const { food, snakes } = game.step(s, ['right', null, null, null])
  expect(snakes[0]!.body).toEqual([])
  for (const x of [4, 2]) expect(food).toContainEqual({ x, y: 5 })
})

test('the edge falls exactly when shrinksIn says it will', () => {
  let s = board([
    { body: line(8, 8, 3, 0, 1), direction: 'up' },
    { body: line(12, 8, 3, 0, 1), direction: 'up' },
  ])
  const loop: Direction[] = ['right', 'down', 'left', 'up']
  for (let i = 0; i < 28; i++) {
    const { shrinksIn, nextSafe, safe } = game.observe(s, 0)!
    s = game.step(s, [loop[i % 4]!, loop[i % 4]!, null, null])
    expect(s.safe).toEqual(shrinksIn === 1 ? nextSafe : safe)
  }
  expect(s.safe).not.toEqual(board([]).safe)
})

test('a disqualified snake is out, and later deaths place higher', () => {
  let s = game.init(3)
  s = game.step(s, [null, 'up', 'up', 'up'])
  expect(s.snakes[0]!.death?.cause).toBe('disqualified')
  while (!game.result(s)) s = game.step(s, s.snakes.map((x, i) => (x.death ? null : game.fallback(s, i))))
  expect(game.result(s)!.places[0]).toBe(4)
})

test('every match ends and holds only integers, whatever the seed', () => {
  for (let seed = 0; seed < 40; seed++) {
    let s = game.init(seed)
    while (!game.result(s)) {
      s = game.step(s, s.snakes.map((x, i) => (x.death ? null : game.fallback(s, i))))
      hashState(s)
    }
    expect(s.turn).toBeLessThanOrEqual(300)
  }
})

test('random moves never break the board', () => {
  const directions: Direction[] = ['up', 'down', 'left', 'right']
  const key = (p: Point) => `${p.x},${p.y}`
  for (let seed = 0; seed < 200; seed++) {
    const moves = createRng(seed + 1000) // not the match's own seed, so moves and food are unrelated
    let s = game.init(seed)
    while (!game.result(s)) {
      s = game.step(s, s.snakes.map((x) => (x.death ? null : directions[randInt(moves, directions.length)]!)))
      const at = `seed ${seed}, turn ${s.turn}`
      for (const [id, snake] of s.snakes.entries()) {
        if (snake.death) continue
        const head = snake.body[0]
        expect(head && inside(s.safe, head), `${at}: snake ${id} is alive with its head off the board`).toBe(true)
        expect(snake.length, `${at}: snake ${id} has the wrong length`).toBe(snake.body.length)
      }
      const food = s.food.map(key)
      const walls = new Set(s.walls.map(key))
      expect(new Set(food).size, `${at}: two pieces of food share a tile`).toBe(food.length)
      expect(food.filter((f) => walls.has(f)), `${at}: food lies on a wall`).toEqual([])
    }
  }
})
