import { FREE, SIZE, type Direction, type Point, type State } from './rules.ts'

/**
 * Each seat has a colour and a marking, on its land and on its trail, so players can be told apart without
 * seeing colour. The colours are the ones the same seat has in Snake Royale.
 */
export const SEATS = [
  { color: '#e5344d', shade: '#9e1a33', mark: '#ffd0d3', pattern: 'plain', dash: [] },
  { color: '#0f8a5f', shade: '#075c41', mark: '#b6f2d2', pattern: 'stripes', dash: [0.5, 0.5] },
  { color: '#2470f5', shade: '#1247ab', mark: '#cfe1ff', pattern: 'dots', dash: [0.001, 0.5] },
  { color: '#2b2350', shade: '#120c2c', mark: '#b9a9f5', pattern: 'crosses', dash: [1.1, 0.4] },
] as const

const TILE = ['#f4efff', '#e6dcfc']
const TILE_SIDE = '#8d78d0'
const INK = '#1d1547'

/** How long the last effects take, in turns. Players keep going this long after the final turn. */
export const OUTRO = 6
const LABEL_TURNS = 7
/** A cut is shown from the middle of its turn, when the heads are between two tiles. */
const CUT_AT = 0.5
const CUT_TURNS = 3
/** New land grows from the player outwards: each tile takes GROW_TURNS, and the furthest starts SPREAD_TURNS late. */
const GROW_TURNS = 1
const SPREAD_TURNS = 2

const AHEAD: Record<Direction, Point> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } }
const clamp = (n: number) => Math.min(1, Math.max(0, n))
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y
const ahead = (p: Point, d: Direction, t = 1): Point => ({ x: p.x + AHEAD[d].x * t, y: p.y + AHEAD[d].y * t })
const onBoard = ({ x, y }: Point) => x >= 0 && y >= 0 && x < SIZE && y < SIZE

export interface DrawOptions {
  /** Width and height of the drawing in canvas units. */
  size: number
  names: readonly string[]
  /** Skip growing, bursting and flying home, for people who asked for less motion. */
  calm?: boolean
}

/**
 * Draws the match at any moment. position 12.5 is halfway through turn 13. The picture depends only on
 * the arguments, which is what makes scrubbing backwards work.
 */
export function drawMatch(ctx: CanvasRenderingContext2D, states: readonly State[], position: number, options: DrawOptions) {
  const { size, names, calm = false } = options
  const last = states.length - 1
  const index = Math.min(Math.floor(position), last)
  const t = index === last ? 0 : position - index
  const now = states[index]!
  const next = states[Math.min(index + 1, last)]!
  const unit = size / (SIZE + 1)
  const ids = [...now.players.keys()]

  ctx.save()
  ctx.clearRect(0, 0, size, size)
  ctx.scale(unit, unit)
  ctx.translate(0.5, 0.4)
  drawBoard(ctx)
  drawLand(ctx, states, index, position, calm)

  const heads = ids.map((id) => headAt(now, next, id, t, calm))
  for (const id of ids) {
    const cutNow = t >= CUT_AT && losesTrail(now, next, id)
    if (now.players[id]!.out === null && !cutNow) drawTrail(ctx, [...trailOf(states, index, id), heads[id]!], id)
  }
  // Everything that was cut a short while ago, or in the turn that is being played.
  for (let turn = Math.max(1, index + 1 - CUT_TURNS); turn <= Math.min(index + 1, last); turn++) {
    const age = (position - turn + 1 - CUT_AT) / CUT_TURNS
    if (age < 0 || age >= 1) continue
    for (const id of ids) if (losesTrail(states[turn - 1]!, states[turn]!, id)) drawCut(ctx, states, turn, id, age, calm)
  }

  for (const id of ids) {
    const { out } = now.players[id]!
    if (out === null) drawHead(ctx, heads[id]!, next.players[id]!.direction, id, heads[id]!.scale, false)
    else if (position - out < OUTRO) drawExit(ctx, states[out - 1]!, now, id, (position - out) / OUTRO, calm)
  }
  if (position < LABEL_TURNS) {
    ctx.globalAlpha = clamp((LABEL_TURNS - position) / 2)
    for (const id of ids) if (now.players[id]!.out === null) drawLabel(ctx, heads[id]!, names[id] ?? '', id)
  }
  ctx.restore()
}

/** The tiles of a player's trail in the order they were walked, starting with the tile they left home from. */
export function trailOf(states: readonly State[], index: number, id: number): Point[] {
  const { trails } = states[index]!
  const path: Point[] = []
  for (let i = index; i >= 0; i--) {
    const { x, y } = states[i]!.players[id]!
    const isTrail = trails[y]![x] === String(id)
    if (isTrail || path.length > 0) path.unshift({ x, y })
    if (!isTrail) break
  }
  return path
}

/** Whether this player was sent home, or put out, in the turn between two states. The rules do not keep this. */
export function wasCut(before: State, after: State, id: number): boolean {
  const from = before.players[id]!
  const to = after.players[id]!
  if (from.out !== null || before === after) return false
  if (to.out !== null) return true
  const owns = (rows: string[]) => rows[from.y]![from.x] === String(id)
  // Outside, a player stands on their trail. It is still there, or became land, or it was cut.
  if (owns(before.trails)) return !owns(after.trails) && !owns(after.land)
  // At home there is no trail to lose, so only being moved somewhere else shows it.
  const step = ahead(from, to.direction)
  return !same(to, onBoard(step) ? step : from)
}

const losesTrail = (before: State, after: State, id: number) => {
  const { x, y } = before.players[id]!
  return before.trails[y]![x] === String(id) && wasCut(before, after, id)
}

/** Where to draw the head part way through a turn, and how big. */
function headAt(now: State, next: State, id: number, t: number, calm: boolean): Point & { scale: number } {
  const from = now.players[id]!
  const to = next.players[id]!
  if (!wasCut(now, next, id)) return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, scale: 1 }
  if (calm) return { ...(t < CUT_AT ? from : to), scale: 1 }
  // Steps into the cut, then shrinks there and grows again at home. Whoever is out does not come back.
  if (t < CUT_AT || to.out !== null) return { ...ahead(from, to.direction, Math.min(t, CUT_AT)), scale: 1 }
  const back = (t - CUT_AT) / (1 - CUT_AT)
  return back < 0.5 ? { ...ahead(from, to.direction, CUT_AT), scale: 1 - back * 2 } : { x: to.x, y: to.y, scale: back * 2 - 1 }
}

function drawBoard(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = TILE_SIDE
  ctx.fillRect(0, 0.3, SIZE, SIZE)
  ctx.fillStyle = TILE[0]!
  ctx.fillRect(0, 0, SIZE, SIZE)
  ctx.fillStyle = TILE[1]!
  for (let y = 0; y < SIZE; y++) for (let x = (y + 1) % 2; x < SIZE; x += 2) ctx.fillRect(x, y, 1, 1)
}

function drawLand(ctx: CanvasRenderingContext2D, states: readonly State[], index: number, position: number, calm: boolean) {
  const { land } = states[index]!
  const oldest = Math.max(0, index - GROW_TURNS - SPREAD_TURNS)
  const growing: (Point & { owner: string; scale: number })[] = []
  const settled = land.map((row, y) =>
    [...row].map((owner, x) => {
      if (calm) return owner
      let turn = index
      while (turn > oldest && states[turn - 1]!.land[y]![x] === owner) turn--
      if (turn === oldest) return owner
      // Land that nobody has any more shrinks away, and everything else grows over what was there.
      const before = states[turn - 1]!.land[y]![x]!
      const claimer = states[turn]!.players[Number(owner === FREE ? before : owner)]!
      const delay = Math.min(SPREAD_TURNS, (Math.abs(x - claimer.x) + Math.abs(y - claimer.y)) / 8)
      const grown = clamp((position - turn - delay) / GROW_TURNS)
      if (grown === 1) return owner
      if (owner === FREE) growing.push({ x, y, owner: before, scale: 1 - grown })
      else growing.push({ x, y, owner, scale: grown })
      return owner === FREE ? FREE : before
    }),
  )
  SEATS.forEach(({ color, shade }, id) => {
    const tiles = settled.flatMap((row, y) => row.flatMap((owner, x) => (owner === String(id) ? [{ x, y }] : [])))
    // The side is only visible under the lowest tile of a piece of land.
    ctx.fillStyle = shade
    for (const { x, y } of tiles) if (settled[y + 1]?.[x] !== String(id)) ctx.fillRect(x, y + 1, 1, 0.25)
    ctx.fillStyle = color
    // A little too big, or thin lines show between the tiles when a tile is not a whole number of pixels.
    for (const { x, y } of tiles) ctx.fillRect(x, y, 1.03, 1.03)
    drawMarks(ctx, tiles, id)
  })
  for (const { x, y, owner, scale } of growing) {
    ctx.fillStyle = SEATS[Number(owner)]!.color
    ctx.fillRect(x + 0.5 - scale / 2, y + 0.5 - scale / 2, scale, scale)
  }
}

/** The seat's pattern, in one path for all its tiles. Stripes join up across tiles. */
function drawMarks(ctx: CanvasRenderingContext2D, tiles: Point[], id: number) {
  const { pattern, mark } = SEATS[id]!
  if (pattern === 'plain' || tiles.length === 0) return
  ctx.save()
  ctx.globalAlpha = 0.6
  ctx.strokeStyle = mark
  ctx.lineCap = pattern === 'stripes' ? 'butt' : 'round'
  ctx.lineWidth = pattern === 'dots' ? 0.36 : 0.16
  ctx.beginPath()
  for (const { x, y } of tiles) {
    if (pattern === 'stripes') {
      ctx.moveTo(x, y + 1)
      ctx.lineTo(x + 1, y)
    } else if ((x + y) % 2 === 0) {
      const arm = pattern === 'dots' ? 0.001 : 0.26
      ctx.moveTo(x + 0.5 - arm, y + 0.5)
      ctx.lineTo(x + 0.5 + arm, y + 0.5)
      if (pattern === 'dots') continue
      ctx.moveTo(x + 0.5, y + 0.5 - arm)
      ctx.lineTo(x + 0.5, y + 0.5 + arm)
    }
  }
  ctx.stroke()
  ctx.restore()
}

/** The path ends at the head, so a trail that has only just begun already has a beginning and an end. */
function drawTrail(ctx: CanvasRenderingContext2D, path: Point[], id: number) {
  if (path.length < 2) return
  const { color, mark, dash } = SEATS[id]!
  const trace = (width: number, style: string) => {
    ctx.lineWidth = width
    ctx.strokeStyle = style
    ctx.beginPath()
    path.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x + 0.5, p.y + 0.5) : ctx.lineTo(p.x + 0.5, p.y + 0.5)))
    ctx.stroke()
  }
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  // White around it, so it also stands out on land of the same or another dark colour.
  trace(0.84, '#fff')
  trace(0.58, color)
  if (id > 0) {
    ctx.setLineDash([...dash])
    trace(0.2, mark)
  }
  ctx.restore()
}

/** A trail that was cut fades away, with a ring where the player was. */
function drawCut(ctx: CanvasRenderingContext2D, states: readonly State[], turn: number, id: number, age: number, calm: boolean) {
  const before = states[turn - 1]!.players[id]!
  const end = calm ? before : ahead(before, states[turn]!.players[id]!.direction, CUT_AT)
  ctx.save()
  ctx.globalAlpha = (1 - age) * 0.8
  drawTrail(ctx, [...trailOf(states, turn - 1, id), end], id)
  if (!calm) {
    ctx.strokeStyle = SEATS[id]!.shade
    ctx.lineWidth = 0.4 * (1 - age)
    ctx.beginPath()
    ctx.arc(end.x + 0.5, end.y + 0.5, 0.6 + 2 * (1 - (1 - age) ** 3), 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.restore()
}

/** Out of the match: the head stays where it was for a moment and fades. */
function drawExit(ctx: CanvasRenderingContext2D, before: State, after: State, id: number, age: number, calm: boolean) {
  const { direction } = after.players[id]!
  const at = calm ? before.players[id]! : ahead(before.players[id]!, direction, CUT_AT)
  ctx.save()
  ctx.globalAlpha = 1 - age
  drawHead(ctx, { x: at.x, y: at.y - (calm ? 0 : age * 1.5) }, direction, id, 1.2, true)
  ctx.restore()
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
}

/** Bigger than a tile, because a tile is only about 11 pixels wide on a phone. */
function drawHead(ctx: CanvasRenderingContext2D, { x, y }: Point, direction: Direction, id: number, scale: number, out: boolean) {
  const { color, shade } = SEATS[id]!
  const { x: ax, y: ay } = AHEAD[direction]
  ctx.save()
  ctx.translate(x + 0.5, y + 0.5)
  ctx.scale(scale, scale)
  dot(ctx, 0, 0.1, 0.94, '#fff')
  dot(ctx, 0, 0.16, 0.76, shade)
  dot(ctx, 0, 0, 0.76, color)
  for (const side of [-1, 1]) {
    const ex = ax * 0.2 - ay * side * 0.35
    const ey = ay * 0.2 + ax * side * 0.35
    if (out) {
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 0.13
      ctx.beginPath()
      ctx.moveTo(ex - 0.17, ey - 0.17)
      ctx.lineTo(ex + 0.17, ey + 0.17)
      ctx.moveTo(ex + 0.17, ey - 0.17)
      ctx.lineTo(ex - 0.17, ey + 0.17)
      ctx.stroke()
    } else {
      dot(ctx, ex, ey, 0.26, '#fff')
      dot(ctx, ex + ax * 0.09, ey + ay * 0.09, 0.13, INK)
    }
  }
  ctx.restore()
}

function drawLabel(ctx: CanvasRenderingContext2D, head: Point, name: string, id: number) {
  ctx.font = '700 1.1px "Baloo 2 Variable", system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const width = ctx.measureText(name).width + 0.9
  const x = Math.min(SIZE - width / 2, Math.max(width / 2, head.x + 0.5))
  const y = head.y < 2.5 ? head.y + 2.5 : head.y - 1.3
  ctx.fillStyle = SEATS[id]!.color
  ctx.beginPath()
  ctx.roundRect(x - width / 2, y - 0.7, width, 1.4, 0.3)
  ctx.fill()
  ctx.fillStyle = '#fff'
  ctx.fillText(name, x, y + 0.06)
}
