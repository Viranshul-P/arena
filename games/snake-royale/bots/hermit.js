// Hermit: stays near the centre of nextSafe, keeps away from other heads, and only eats when food is close.
const MOVES = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }

function act({ you, nextSafe, safe, walls, snakes, food }) {
  const me = snakes.find((s) => s.id === you)
  const head = me.body[0]
  const rivals = snakes.filter((s) => s.id !== you)
  const blocked = [...walls, ...snakes.flatMap((s) => s.body)]
  const centre = { x: (nextSafe.minX + nextSafe.maxX) / 2, y: (nextSafe.minY + nextSafe.maxY) / 2 }

  const isOpen = (area, x, y) =>
    x >= area.minX &&
    x <= area.maxX &&
    y >= area.minY &&
    y <= area.maxY &&
    !blocked.some((b) => b.x === x && b.y === y)

  let moves = Object.keys(MOVES).filter((m) => isOpen(nextSafe, head.x + MOVES[m][0], head.y + MOVES[m][1]))
  if (moves.length === 0) {
    moves = Object.keys(MOVES).filter((m) => isOpen(safe, head.x + MOVES[m][0], head.y + MOVES[m][1]))
  }
  if (moves.length === 0) return me.direction

  let best = moves[0]
  let bestScore = -Infinity
  for (const move of moves) {
    const x = head.x + MOVES[move][0]
    const y = head.y + MOVES[move][1]
    const far = (p) => Math.abs(p.x - x) + Math.abs(p.y - y)

    let score = -far(centre) * 2
    for (const rival of rivals) {
      if (far(rival.body[0]) <= 1) score -= 200
    }
    const nearestFood = Math.min(99, ...food.map(far))
    if (nearestFood <= 2) score += (3 - nearestFood) * 3

    if (score > bestScore) {
      best = move
      bestScore = score
    }
  }
  return best
}
