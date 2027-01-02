import { createRng, randInt, shuffle, type Game, type Rng } from '@arena/engine'
import { FIRST_MAPS, maps } from './maps.ts'

export const PLAYERS = 4
export const MAX_TURNS = 300
export const START_LENGTH = 3
const MIN_FOOD = 6
/** The edge starts falling after this turn, then again every SHRINK_EVERY turns. */
const SHRINK_START = 20
const SHRINK_EVERY = 5
const MIN_SAFE_SIZE = 3

export type Direction = 'up' | 'down' | 'left' | 'right'
export interface Point {
  x: number
  y: number
}
/** Inclusive on every side. */
export interface Area {
  minX: number
  minY: number
  maxX: number
  maxY: number
}
export type Cause = 'edge' | 'wall' | 'self' | 'body' | 'head' | 'disqualified'

export interface Snake {
  /** Head first. Empty once dead. */
  body: Point[]
  direction: Direction
  /** Kept after death, because it breaks ties. */
  length: number
  kills: number
  death: { turn: number; cause: Cause; by: number | null } | null
}

export interface State {
  turn: number
  rng: Rng
  map: string
  width: number
  height: number
  walls: Point[]
  safe: Area
  nextSafe: Area
  food: Point[]
  snakes: Snake[]
}

export interface Observation {
  turn: number
  you: number
  board: { width: number; height: number }
  safe: Area
  nextSafe: Area
  shrinksIn: number
  food: Point[]
  walls: Point[]
  snakes: { id: number; length: number; direction: Direction; body: Point[] }[]
}

const STEPS: Record<Direction, Point> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
}
const DIRECTIONS = Object.keys(STEPS) as Direction[]
const OPPOSITE: Record<Direction, Direction> = { up: 'down', down: 'up', left: 'right', right: 'left' }

const move = (p: Point, d: Direction): Point => ({ x: p.x + STEPS[d].x, y: p.y + STEPS[d].y })
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y
const has = (points: Point[], p: Point) => points.some((q) => same(p, q))
export const inside = (a: Area, p: Point) => p.x >= a.minX && p.x <= a.maxX && p.y >= a.minY && p.y <= a.maxY

/** Turns until the edge next falls. 1 means it falls at the end of this turn. */
function shrinksIn(turn: number): number {
  const first = SHRINK_START
  return turn < first ? first - turn : SHRINK_EVERY - ((turn - first) % SHRINK_EVERY)
}

/** Takes one row or column off a random side. */
function shrink(rng: Rng, area: Area): Area {
  const next = { ...area }
  const wide = area.maxX - area.minX + 1 > MIN_SAFE_SIZE
  const tall = area.maxY - area.minY + 1 > MIN_SAFE_SIZE
  const cuts = [
    ...(wide ? [() => next.minX++, () => next.maxX--] : []),
    ...(tall ? [() => next.minY++, () => next.maxY--] : []),
  ]
  if (cuts.length > 0) cuts[randInt(rng, cuts.length)]!()
  return next
}

function addFood(state: State): void {
  const taken = new Set<number>()
  const key = (p: Point) => p.y * state.width + p.x
  for (const p of [...state.food, ...state.walls, ...state.snakes.flatMap((s) => s.body)]) taken.add(key(p))
  const { minX, minY, maxX, maxY } = state.nextSafe
  const free: Point[] = []
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) if (!taken.has(key({ x, y }))) free.push({ x, y })
  }
  while (state.food.length < MIN_FOOD && free.length > 0) {
    state.food.push(...free.splice(randInt(state.rng, free.length), 1))
  }
}

/** The map of a new match. The replay keeps its name, so maps added later do not change this match. */
function setup(seed: number): string {
  return maps[randInt(createRng(seed), maps.length)]!.name
}

function init(seed: number, mapName?: string): State {
  const rng = createRng(seed)
  // Rolled even when the replay names the map, so that every roll after it stays the same.
  const roll = randInt(rng, FIRST_MAPS.length)
  const name = mapName === undefined ? FIRST_MAPS[roll] : mapName
  const map = maps.find((m) => m.name === name)
  if (!map) throw new Error(`This replay uses a map that Arena does not have: ${JSON.stringify(name).slice(0, 60)}`)
  const safe = { minX: 0, minY: 0, maxX: map.width - 1, maxY: map.height - 1 }
  const state: State = {
    turn: 0,
    rng,
    map: map.name,
    width: map.width,
    height: map.height,
    walls: map.walls,
    safe,
    nextSafe: shrink(rng, safe),
    food: [],
    snakes: shuffle(rng, [...map.spawns]).map(({ head, direction }) => {
      const body = [head]
      while (body.length < START_LENGTH) body.push(move(body.at(-1)!, OPPOSITE[direction]))
      return { body, direction, length: START_LENGTH, kills: 0, death: null }
    }),
  }
  addFood(state)
  return state
}

function observe(state: State, player: number): Observation | null {
  if (state.snakes[player]!.death) return null
  return {
    turn: state.turn,
    you: player,
    board: { width: state.width, height: state.height },
    safe: state.safe,
    nextSafe: state.nextSafe,
    shrinksIn: shrinksIn(state.turn),
    food: state.food,
    walls: state.walls,
    snakes: state.snakes.flatMap((s, id) =>
      s.death ? [] : [{ id, length: s.length, direction: s.direction, body: s.body }],
    ),
  }
}

function validate(_state: State, _player: number, action: unknown): Direction | null {
  return DIRECTIONS.includes(action as Direction) ? (action as Direction) : null
}

function fallback(state: State, player: number): Direction {
  const { body, direction } = state.snakes[player]!
  const blocked = [...state.walls, ...state.snakes.flatMap((s) => s.body)]
  const open = (d: Direction) => {
    const p = move(body[0]!, d)
    return inside(state.nextSafe, p) && !has(blocked, p)
  }
  return [direction, ...DIRECTIONS].find(open) ?? direction
}

function step(state: State, actions: (Direction | null)[]): State {
  const turn = state.turn + 1
  const next: State = {
    ...state,
    turn,
    rng: { ...state.rng },
    snakes: state.snakes.map((snake, id) => {
      if (snake.death) return snake
      const action = actions[id]
      if (!action) return { ...snake, death: { turn, cause: 'disqualified', by: null } }
      // Reversing would mean biting your own neck, so like classic Snake it is ignored.
      const direction = action === OPPOSITE[snake.direction] ? snake.direction : action
      const head = move(snake.body[0]!, direction)
      const body = [head, ...snake.body]
      if (!has(state.food, head)) body.pop()
      return { ...snake, direction, body, length: body.length }
    }),
  }
  const moved = next.snakes.filter((s) => !s.death)
  next.food = state.food.filter((f) => !moved.some((s) => same(s.body[0]!, f)))

  if (shrinksIn(state.turn) === 1) {
    next.safe = state.nextSafe
    next.nextSafe = shrink(next.rng, next.safe)
  }

  // Everyone moved at once, so every death is decided before any body is taken off the board.
  const deaths = next.snakes.map((snake, id) => (snake.death ? null : findDeath(next, snake, id)))
  deaths.forEach((death, id) => {
    if (!death) return
    next.snakes[id]!.death = { turn, ...death }
    if (death.by !== null) next.snakes[death.by]!.kills++
  })

  // Dead snakes leave food behind: one piece for every second segment.
  const living = next.snakes.filter((s) => !s.death).flatMap((s) => s.body)
  for (const snake of next.snakes) {
    if (!snake.death || snake.body.length === 0) continue
    for (const [i, p] of snake.body.entries()) {
      const free = inside(next.nextSafe, p) && !has(next.food, p) && !has(living, p) && !has(next.walls, p)
      if (i % 2 === 0 && free) next.food.push(p)
    }
    snake.body = []
  }
  next.food = next.food.filter((f) => inside(next.safe, f))
  addFood(next)
  return next
}

function findDeath(state: State, snake: Snake, id: number): { cause: Cause; by: number | null } | null {
  const head = snake.body[0]!
  if (!inside(state.safe, head)) return { cause: 'edge', by: null }
  if (has(state.walls, head)) return { cause: 'wall', by: null }
  if (has(snake.body.slice(1), head)) return { cause: 'self', by: null }
  for (const [other, rival] of state.snakes.entries()) {
    if (other === id || rival.death) continue
    if (has(rival.body.slice(1), head)) return { cause: 'body', by: other }
    if (same(rival.body[0]!, head) && rival.length >= snake.length) return { cause: 'head', by: other }
  }
  return null
}

function result(state: State) {
  const alive = state.snakes.filter((s) => !s.death).length
  if (alive > 1 && state.turn < MAX_TURNS) return null
  // Whoever lasts longest places higher. Length breaks a tie, then it is shared.
  const score = (s: Snake) => (s.death?.turn ?? MAX_TURNS + 1) * 1000 + s.length
  return { places: state.snakes.map((s) => 1 + state.snakes.filter((o) => score(o) > score(s)).length) }
}

export const snakeRoyale: Game<State, Direction, Observation> = {
  id: 'snake-royale',
  version: '1.0.0',
  players: PLAYERS,
  setup,
  init,
  observe,
  validate,
  fallback,
  step,
  result,
}
