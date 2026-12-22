/** One tile. x grows to the right, y grows DOWN. The top left tile is { x: 0, y: 0 }. */
interface Point {
  x: number
  y: number
}

/** A rectangle of tiles. Every side is included. */
interface Area {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

type Move = 'up' | 'down' | 'left' | 'right'

interface Snake {
  /** Compare with observation.you to find yourself. */
  id: number
  length: number
  direction: Move
  /** Every tile the snake covers, head first. */
  body: Point[]
}

interface Observation {
  turn: number
  /** Your snake's id. */
  you: number
  board: { width: number; height: number }
  /** Tiles still standing. Leaving this area kills you. */
  safe: Area
  /** What will be left the next time the edge falls. */
  nextSafe: Area
  /** Turns until the edge falls. 1 means it falls right after this move. */
  shrinksIn: number
  food: Point[]
  walls: Point[]
  /** Every living snake, including yours. */
  snakes: Snake[]
}

/** Lines you log show up under the board, next to the turn that wrote them. */
declare const console: { log(...values: unknown[]): void }
