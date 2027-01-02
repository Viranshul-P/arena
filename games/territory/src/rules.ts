import { createRng, shuffle, type Game } from '@arena/engine'

export const PLAYERS = 4
export const MAX_TURNS = 200
export const SIZE = 32
/** A tile that nobody owns, or that has no trail. */
export const FREE = '.'

export type Direction = 'up' | 'down' | 'left' | 'right'
export interface Point {
  x: number
  y: number
}
export interface Player extends Point {
  direction: Direction
  /** How many tiles the player owns. */
  land: number
  /** The turn the player went out, or null while still in. */
  out: number | null
}

export interface State {
  turn: number
  /** Rows of text: land[y][x] is the id of the owner, or FREE. */
  land: string[]
  /** The same for trails. A player who is not on their own land always stands on their own trail. */
  trails: string[]
  players: Player[]
}

export interface Observation {
  turn: number
  turnsLeft: number
  you: number
  /** players[you] is you. */
  players: (Point & { direction: Direction; land: number; out: boolean })[]
  land: string[]
  trails: string[]
}

const STEPS: Record<Direction, Point> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
}
const DIRECTIONS = Object.keys(STEPS) as Direction[]
const OPPOSITE: Record<Direction, Direction> = { up: 'down', down: 'up', left: 'right', right: 'left' }

/** The middle of each 3x3 home. Each one is the one before it after a quarter turn of the board, and so is its direction. */
export const HOMES: readonly (Point & { direction: Direction })[] = [
  { x: 7, y: 7, direction: 'right' },
  { x: 24, y: 7, direction: 'down' },
  { x: 24, y: 24, direction: 'left' },
  { x: 7, y: 24, direction: 'up' },
]

const move = (p: Point, d: Direction): Point => ({ x: p.x + STEPS[d].x, y: p.y + STEPS[d].y })
const onBoard = ({ x, y }: Point) => x >= 0 && y >= 0 && x < SIZE && y < SIZE
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y
const distance = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

type Grid = string[][]
const open = (rows: string[]): Grid => rows.map((row) => [...row])
const close = (grid: Grid) => grid.map((row) => row.join(''))
const at = (grid: Grid | string[], p: Point) => grid[p.y]![p.x]!
const replace = (grid: Grid, from: string, to: string) =>
  grid.forEach((row) => row.forEach((tile, x) => tile === from && (row[x] = to)))

function init(seed: number): State {
  const homes = shuffle(createRng(seed), [...HOMES])
  const empty = FREE.repeat(SIZE)
  const land = open(Array.from({ length: SIZE }, () => empty))
  homes.forEach(({ x, y }, id) => {
    for (const row of land.slice(y - 1, y + 2)) row.fill(String(id), x - 1, x + 2)
  })
  return {
    turn: 0,
    land: close(land),
    trails: Array.from({ length: SIZE }, () => empty),
    players: homes.map((home) => ({ ...home, land: 9, out: null })),
  }
}

function observe({ turn, land, trails, players }: State, you: number): Observation | null {
  if (players[you]!.out !== null) return null
  return {
    turn,
    turnsLeft: MAX_TURNS - turn,
    you,
    players: players.map((p) => ({ ...p, out: p.out !== null })),
    land,
    trails,
  }
}

function validate(_state: State, _player: number, action: unknown): Direction | null {
  return DIRECTIONS.includes(action as Direction) ? (action as Direction) : null
}

/** Stays on, or goes back to, its own land if that is next to it. */
function fallback({ land, trails, players }: State, player: number): Direction {
  const me = players[player]!
  const id = String(player)
  const safe = [me.direction, ...DIRECTIONS].filter((d) => {
    const to = move(me, d)
    return d !== OPPOSITE[me.direction] && onBoard(to) && at(trails, to) !== id
  })
  return safe.find((d) => at(land, move(me, d)) === id) ?? safe[0] ?? me.direction
}

/** Every tile that this player's land and trail cut off from the edge of the board, in four directions. */
function closedIn(land: Grid, trails: Grid, id: string): Point[] {
  const outside = new Set<number>()
  const queue: Point[] = []
  const visit = (p: Point) => {
    const key = p.y * SIZE + p.x
    if (!onBoard(p) || outside.has(key) || at(land, p) === id || at(trails, p) === id) return
    outside.add(key)
    queue.push(p)
  }
  for (let i = 0; i < SIZE; i++) {
    for (const p of [{ x: i, y: 0 }, { x: i, y: SIZE - 1 }, { x: 0, y: i }, { x: SIZE - 1, y: i }]) visit(p)
  }
  while (queue.length > 0) {
    const p = queue.pop()!
    for (const d of DIRECTIONS) visit(move(p, d))
  }
  return land.flatMap((row, y) =>
    row.flatMap((owner, x) => (owner === id || trails[y]![x] === id || outside.has(y * SIZE + x) ? [] : [{ x, y }])),
  )
}

/** Gives every player in `home` their trail and what it closes in, all worked out from the same board. */
function claim(land: Grid, trails: Grid, home: number[]): void {
  const claims = new Map<number, string>()
  for (const player of home) {
    for (const { x, y } of closedIn(land, trails, String(player))) {
      const key = y * SIZE + x
      // Two players closed this tile in, so neither gets it.
      claims.set(key, claims.has(key) ? at(land, { x, y }) : String(player))
    }
  }
  for (const [key, owner] of claims) land[Math.floor(key / SIZE)]![key % SIZE] = owner
  for (const player of home) {
    const id = String(player)
    trails.forEach((row, y) => row.forEach((trail, x) => trail === id && (land[y]![x] = id)))
    replace(trails, id, FREE)
  }
}

/** The nearest own tile, then the lowest y, then the lowest x. Tiles where someone stands count only if there is no other. */
function wayHome(land: Grid, player: number, from: Point, standing: Point[]): Point {
  const own = land.flatMap((row, y) => row.flatMap((owner, x) => (owner === String(player) ? [{ x, y }] : [])))
  const empty = own.filter((p) => !standing.some((s) => same(s, p)))
  // Already in order of y and x, and only a smaller distance replaces an earlier tile.
  return (empty.length > 0 ? empty : own).reduce((best, p) => (distance(from, p) < distance(from, best) ? p : best))
}

function step(state: State, actions: (Direction | null)[]): State {
  const turn = state.turn + 1
  const land = open(state.land)
  const trails = open(state.trails)
  const players = state.players.map((p) => ({ ...p }))
  const cut = new Set<number>()
  const playing = () => [...players.keys()].filter((id) => players[id]!.out === null)
  const isHome = (id: number) => at(land, players[id]!) === String(id)

  // 1. Everyone moves. A disqualified player's land and trail become free.
  for (const id of playing()) {
    const me = players[id]!
    const action = actions[id]
    if (!action) {
      me.out = turn
      replace(land, String(id), FREE)
      replace(trails, String(id), FREE)
      continue
    }
    // Reversing would mean stepping on your own trail, so like in Snake Royale it is ignored.
    if (action !== OPPOSITE[me.direction]) me.direction = action
    const to = move(me, me.direction)
    if (onBoard(to)) Object.assign(me, to)
    else cut.add(id)
  }

  // 2. Cuts, all decided before any trail is taken off the board.
  for (const id of playing()) {
    const trail = at(trails, players[id]!)
    if (trail !== FREE) cut.add(Number(trail))
    const meets = playing().some((other) => other !== id && same(players[other]!, players[id]!))
    if (meets && !isHome(id)) cut.add(id)
  }
  for (const id of cut) replace(trails, String(id), FREE)

  // 3. Land. A player who was cut on the way in has no trail left to claim with.
  claim(land, trails, playing().filter((id) => isHome(id) && trails.some((row) => row.includes(String(id)))))
  for (const me of players) me.land = 0
  for (const row of land) for (const owner of row) if (owner !== FREE) players[Number(owner)]!.land++
  for (const id of playing()) {
    const me = players[id]!
    if (me.land > 0) continue
    me.out = turn
    replace(trails, String(id), FREE)
  }

  // 4. Whoever was cut goes home. Everyone else who is not at home leaves a trail.
  const standing = playing().filter((id) => !cut.has(id))
  for (const id of playing()) {
    const me = players[id]!
    if (cut.has(id)) Object.assign(me, wayHome(land, id, me, standing.map((other) => players[other]!)))
    else if (!isHome(id)) trails[me.y]![me.x] = String(id)
  }
  return { turn, land: close(land), trails: close(trails), players }
}

function result({ turn, players }: State) {
  if (players.filter((p) => p.out === null).length > 1 && turn < MAX_TURNS) return null
  // Everyone still in is above everyone who is out. More land is better, then a later exit. Equal is shared.
  const score = (p: Player) => (p.out === null ? MAX_TURNS + p.land : p.out)
  return { places: players.map((p) => 1 + players.filter((o) => score(o) > score(p)).length) }
}

export const territory: Game<State, Direction, Observation> = {
  id: 'territory',
  version: '1.0.0',
  players: PLAYERS,
  init,
  observe,
  validate,
  fallback,
  step,
  result,
}
