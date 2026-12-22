// Glutton: the open move that ends nearest to any food.
const MOVES = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }

function act({ you, nextSafe, walls, snakes, food }) {
  const head = snakes.find((s) => s.id === you).body[0]
  const blocked = [...walls, ...snakes.flatMap((s) => s.body)]
  let best = 'up'
  let bestDistance = Infinity
  for (const move of Object.keys(MOVES)) {
    const x = head.x + MOVES[move][0]
    const y = head.y + MOVES[move][1]
    if (x < nextSafe.minX || x > nextSafe.maxX || y < nextSafe.minY || y > nextSafe.maxY) continue
    if (blocked.some((b) => b.x === x && b.y === y)) continue
    const distance = Math.min(99, ...food.map((f) => Math.abs(f.x - x) + Math.abs(f.y - y)))
    if (distance < bestDistance) {
      best = move
      bestDistance = distance
    }
  }
  return best
}
