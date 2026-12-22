// Surveyor: counts the tiles it could still reach after each move, then eats and hunts.
const MOVES = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }

function act({ you, board, nextSafe, walls, snakes, food }) {
  const { width } = board
  const me = snakes.find((s) => s.id === you)
  const rivals = snakes.filter((s) => s.id !== you)
  const blocked = new Set(walls.map((p) => p.y * width + p.x))
  // A tail tile will be empty next turn, so it does not block.
  for (const s of snakes) for (const p of s.body.slice(0, -1)) blocked.add(p.y * width + p.x)
  const open = (x, y) =>
    x >= nextSafe.minX &&
    x <= nextSafe.maxX &&
    y >= nextSafe.minY &&
    y <= nextSafe.maxY &&
    !blocked.has(y * width + x)

  const room = (x, y) => {
    const seen = new Set([y * width + x])
    const queue = [[x, y]]
    for (const [cx, cy] of queue) {
      for (const [dx, dy] of Object.values(MOVES)) {
        const key = (cy + dy) * width + cx + dx
        if (seen.has(key) || !open(cx + dx, cy + dy)) continue
        seen.add(key)
        queue.push([cx + dx, cy + dy])
      }
    }
    return seen.size
  }

  const centre = { x: (nextSafe.minX + nextSafe.maxX) / 2, y: (nextSafe.minY + nextSafe.maxY) / 2 }
  let best = me.direction
  let bestScore = -Infinity
  for (const move of Object.keys(MOVES)) {
    const x = me.body[0].x + MOVES[move][0]
    const y = me.body[0].y + MOVES[move][1]
    if (!open(x, y)) continue
    const far = (p) => Math.abs(p.x - x) + Math.abs(p.y - y)
    let score = Math.min(room(x, y), me.length * 2) * 10
    score -= Math.min(20, ...food.map(far)) * 2
    score -= far(centre)
    for (const rival of rivals) {
      if (far(rival.body[0]) !== 1) continue
      score += rival.length >= me.length ? -150 : 15
    }
    if (score > bestScore) {
      best = move
      bestScore = score
    }
  }
  return best
}
