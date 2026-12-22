import type { Area, Point, Snake, State } from './rules.ts'

/** Each seat has a colour and a marking, so snakes can be told apart without seeing colour. */
export const SEATS = [
  { color: '#e5344d', shade: '#9e1a33', mark: '#ffd0d3', dash: [] },
  { color: '#0f8a5f', shade: '#075c41', mark: '#b6f2d2', dash: [0.3, 0.7] },
  { color: '#2470f5', shade: '#1247ab', mark: '#cfe1ff', dash: [0.001, 0.5] },
  { color: '#2b2350', shade: '#120c2c', mark: '#b9a9f5', dash: [0.9, 0.35] },
] as const

const TILE = ['#f4efff', '#e6dcfc']
const TILE_SIDE = '#8d78d0'
const TILE_WARN = ['#ffc4b5', '#ffb09d']
const WALL = '#7a5bd4'
const WALL_SIDE = '#47309a'
const FOOD = '#f0661a'
const FOOD_SIDE = '#a93e07'
const FOOD_SPECK = '#ffc27a'
const INK = '#1d1547'

/** How long the last death effects take, in turns. Players keep going this long after the final turn. */
export const OUTRO = 6
const FALL_TURNS = 4
const LABEL_TURNS = 7

const clamp = (n: number) => Math.min(1, Math.max(0, n))
const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
const inside = (a: Area, x: number, y: number) => x >= a.minX && x <= a.maxX && y >= a.minY && y <= a.maxY
const AHEAD = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } }

export interface DrawOptions {
  /** Width and height of the drawing in canvas units. */
  size: number
  names: readonly string[]
  /** Skip shaking and flying pieces, for people who asked for less motion. */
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
  const unit = size / (Math.max(now.width, now.height) + 1)

  ctx.save()
  ctx.clearRect(0, 0, size, size)
  ctx.scale(unit, unit)
  ctx.translate(0.5, 0.3)
  drawTiles(ctx, states, now, position, calm)
  for (const f of now.food) if (t < 0.6 || next.food.some((n) => n.x === f.x && n.y === f.y)) drawFood(ctx, f, 1)
  for (const f of next.food) if (!now.food.some((n) => n.x === f.x && n.y === f.y)) drawFood(ctx, f, t)

  next.snakes.forEach((snake, id) => {
    const death = snake.death
    if (death && death.turn <= position && position - death.turn < OUTRO) {
      drawDeath(ctx, states[death.turn - 1]!.snakes[id]!, snake, id, position - death.turn, calm)
    }
  })
  now.snakes.forEach((snake, id) => {
    if (!snake.death) drawSnake(ctx, pathAt(snake, next.snakes[id]!, t), next.snakes[id]!.direction, id)
  })
  if (position < LABEL_TURNS) {
    ctx.globalAlpha = clamp((LABEL_TURNS - position) / 2)
    now.snakes.forEach((snake, id) => {
      if (!snake.death) drawLabel(ctx, pathAt(snake, next.snakes[id]!, t)[0]!, names[id] ?? '', id, now.width)
    })
  }
  ctx.restore()
}

function drawTiles(ctx: CanvasRenderingContext2D, states: readonly State[], now: State, position: number, calm: boolean) {
  const start = states[0]!
  const walls = new Set(start.walls.map((w) => w.y * now.width + w.x))
  // Tiles that fell in the last few turns are still on their way down.
  const recent = states[Math.max(0, now.turn - FALL_TURNS)]!
  for (let y = 0; y < now.height; y++) {
    for (let x = 0; x < now.width; x++) {
      if (!inside(recent.safe, x, y)) continue
      const wobble = ((x * 7 + y * 13) % 10) / 10
      let drop = 0
      if (!inside(now.safe, x, y)) {
        let fell = now.turn
        while (fell > 0 && !inside(states[fell - 1]!.safe, x, y)) fell--
        drop = clamp((position - fell - wobble) / (FALL_TURNS - 1.5))
        if (drop >= 1 || calm) continue
      }
      const warn = drop > 0 || !inside(now.nextSafe, x, y)
      const shake = warn && !calm && now.turn > 0 ? Math.sin(position * 9 + wobble * 20) * 0.04 : 0
      ctx.save()
      ctx.translate(x + 0.5 + shake, y + 0.5 + drop * drop * 2.2)
      ctx.scale(1 - drop * 0.7, 1 - drop * 0.7)
      ctx.globalAlpha = 1 - drop * drop
      ctx.fillStyle = warn ? '#d0634b' : TILE_SIDE
      ctx.fillRect(-0.5, -0.2, 1, 1)
      ctx.fillStyle = (warn ? TILE_WARN : TILE)[(x + y) % 2]!
      ctx.fillRect(-0.5, -0.5, 1, 1)
      if (walls.has(y * now.width + x)) {
        ctx.fillStyle = WALL_SIDE
        block(ctx, -0.46, -0.3, 0.92, 0.76)
        ctx.fillStyle = WALL
        block(ctx, -0.46, -0.62, 0.92, 0.84)
      }
      ctx.restore()
    }
  }
}

function block(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, 0.14)
  ctx.fill()
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2)
  ctx.fill()
}

function drawFood(ctx: CanvasRenderingContext2D, { x, y }: Point, scale: number) {
  ctx.save()
  ctx.translate(x + 0.5, y + 0.5)
  ctx.scale(scale, scale)
  dot(ctx, 0, 0.09, 0.31, FOOD_SIDE)
  dot(ctx, 0, 0, 0.31, FOOD)
  for (const [sx, sy] of [[-0.12, -0.1], [0.08, -0.15], [0.15, 0.05], [-0.04, 0.08]] as const) dot(ctx, sx, sy, 0.045, FOOD_SPECK)
  ctx.restore()
}

/** The snake's centre line, part way through a move. */
function pathAt(now: Snake, next: Snake, t: number): Point[] {
  const head = now.body[0]!
  const ahead = AHEAD[next.direction]
  const tail = now.body.at(-1)!
  const grew = next.length > now.length
  if (t === 0) return now.body
  return [
    { x: head.x + ahead.x * t, y: head.y + ahead.y * t },
    ...now.body.slice(0, -1),
    grew ? tail : lerp(tail, now.body.at(-2)!, t),
  ]
}

function drawSnake(ctx: CanvasRenderingContext2D, path: Point[], direction: Snake['direction'], id: number) {
  const seat = SEATS[id]!
  const trace = (dy: number) => {
    ctx.beginPath()
    path.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x + 0.5, p.y + 0.5 + dy) : ctx.lineTo(p.x + 0.5, p.y + 0.5 + dy)))
    ctx.stroke()
  }
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.lineWidth = 0.68
  ctx.strokeStyle = seat.shade
  trace(0.14)
  ctx.strokeStyle = seat.color
  trace(0)
  if (id > 0) {
    ctx.lineWidth = id === 2 ? 0.24 : 0.16
    ctx.strokeStyle = seat.mark
    ctx.setLineDash([...seat.dash])
    trace(0)
  }
  ctx.restore()
  drawHead(ctx, path[0]!, direction, id, false)
}

function drawHead(ctx: CanvasRenderingContext2D, head: Point, direction: Snake['direction'], id: number, dead: boolean) {
  const seat = SEATS[id]!
  const { x: ax, y: ay } = AHEAD[direction]
  const x = head.x + 0.5
  const y = head.y + 0.5
  dot(ctx, x, y + 0.14, 0.44, seat.shade)
  dot(ctx, x, y, 0.44, seat.color)
  for (const side of [-1, 1]) {
    const ex = x + ax * 0.12 - ay * side * 0.21
    const ey = y + ay * 0.12 + ax * side * 0.21
    if (dead) {
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 0.07
      ctx.beginPath()
      ctx.moveTo(ex - 0.1, ey - 0.1)
      ctx.lineTo(ex + 0.1, ey + 0.1)
      ctx.moveTo(ex + 0.1, ey - 0.1)
      ctx.lineTo(ex - 0.1, ey + 0.1)
      ctx.stroke()
    } else {
      dot(ctx, ex, ey, 0.15, '#fff')
      dot(ctx, ex + ax * 0.05, ey + ay * 0.05, 0.075, INK)
    }
  }
}

function drawDeath(ctx: CanvasRenderingContext2D, before: Snake, after: Snake, id: number, age: number, calm: boolean) {
  const path = pathAt(before, after, 1)
  const head = path[0]!
  const seat = SEATS[id]!
  ctx.save()
  if (after.death!.cause === 'edge' && !calm) {
    // Over the side: the whole snake follows the tiles down.
    const drop = clamp(age / 3)
    ctx.translate(head.x + 0.5, head.y + 0.5 + drop * drop * 2.5)
    ctx.scale(1 - drop * 0.8, 1 - drop * 0.8)
    ctx.translate(-head.x - 0.5, -head.y - 0.5)
    ctx.globalAlpha = 1 - drop * drop
    if (drop < 1) {
      drawSnake(ctx, path, after.direction, id)
      drawHead(ctx, head, after.direction, id, true)
    }
    ctx.restore()
    return
  }
  // Pop, one segment at a time from the head.
  path.slice(1).forEach((p, i) => {
    const local = age - Math.min(i * 0.18, 2.5)
    const grow = local < 0.5 ? 1 + clamp(local * 2) * 0.35 : 1.35 * (1 - clamp((local - 0.5) / 0.6))
    dot(ctx, p.x + 0.5, p.y + 0.5, 0.34 * grow, local > 0 && local < 0.5 ? '#fff' : seat.color)
  })
  const boom = clamp(age / 2.5)
  if (!calm && boom < 1) {
    const reach = 1 - (1 - boom) ** 3
    ctx.globalAlpha = 1 - boom
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 0.35 * (1 - boom)
    ctx.beginPath()
    ctx.arc(head.x + 0.5, head.y + 0.5, reach * 2.2, 0, Math.PI * 2)
    ctx.stroke()
    for (let i = 0; i < 10; i++) {
      const angle = (i / 10) * Math.PI * 2 + id
      const far = reach * (i % 2 ? 2.4 : 1.6)
      dot(ctx, head.x + 0.5 + Math.cos(angle) * far, head.y + 0.5 + Math.sin(angle) * far, 0.17 * (1 - boom), i % 2 ? seat.color : FOOD)
    }
  }
  const fade = clamp((age - 2) / 2.5)
  if (fade < 1) {
    ctx.globalAlpha = 1 - fade
    ctx.translate(head.x + 0.5, head.y + 0.5 - (calm ? 0 : fade))
    const swell = 1 + 0.45 * clamp(age * 2)
    ctx.scale(swell, swell)
    ctx.translate(-head.x - 0.5, -head.y - 0.5)
    drawHead(ctx, head, after.direction, id, true)
  }
  ctx.restore()
}

function drawLabel(ctx: CanvasRenderingContext2D, head: Point, name: string, id: number, boardWidth: number) {
  ctx.font = '700 0.72px "Baloo 2 Variable", system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const width = ctx.measureText(name).width + 0.6
  const x = Math.min(boardWidth - width / 2, Math.max(width / 2, head.x + 0.5))
  const y = head.y < 1.5 ? head.y + 1.6 : head.y - 0.65
  ctx.fillStyle = SEATS[id]!.color
  block(ctx, x - width / 2, y - 0.45, width, 0.9)
  ctx.fillStyle = '#fff'
  ctx.fillText(name, x, y + 0.04)
}
