// Wobble: any move that does not kill it right now.
const MOVES = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }

function act({ you, safe, walls, snakes }) {
  const head = snakes.find((s) => s.id === you).body[0]
  const blocked = [...walls, ...snakes.flatMap((s) => s.body)]
  const open = Object.keys(MOVES).filter((move) => {
    const x = head.x + MOVES[move][0]
    const y = head.y + MOVES[move][1]
    const onBoard = x >= safe.minX && x <= safe.maxX && y >= safe.minY && y <= safe.maxY
    return onBoard && !blocked.some((b) => b.x === x && b.y === y)
  })
  return open.length > 0 ? open[Math.floor(Math.random() * open.length)] : 'up'
}
