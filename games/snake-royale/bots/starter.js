// This is your snake. act() runs once every turn and returns
// 'up', 'down', 'left' or 'right'. Change something, then press Run match.

const MOVES = {
  up: { x: 0, y: -1 }, // y grows downwards
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
}

/** @param {Observation} observation */
function act(observation) {
  const me = observation.snakes.find((snake) => snake.id === observation.you)
  const head = me.body[0]

  // Keep only the moves that will not kill us straight away.
  const safeMoves = Object.keys(MOVES).filter((move) => {
    const next = { x: head.x + MOVES[move].x, y: head.y + MOVES[move].y }
    return isFree(next, observation)
  })

  // TRY THIS: go for food. Delete the // in front of the next two lines.
  // const food = nearest(head, observation.food)
  // safeMoves.sort((a, b) => distance(step(head, a), food) - distance(step(head, b), food))

  return safeMoves[0] ?? 'up'
}

/** @param {Point} tile @param {Observation} observation */
function isFree(tile, observation) {
  const { nextSafe, walls, snakes } = observation
  const onBoard =
    tile.x >= nextSafe.minX && tile.x <= nextSafe.maxX && tile.y >= nextSafe.minY && tile.y <= nextSafe.maxY
  const blocked = [...walls, ...snakes.flatMap((snake) => snake.body)]
  return onBoard && !blocked.some((b) => b.x === tile.x && b.y === tile.y)
}

function step(from, move) {
  return { x: from.x + MOVES[move].x, y: from.y + MOVES[move].y }
}

function distance(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
}

function nearest(from, tiles) {
  return tiles.reduce((best, tile) => (distance(from, tile) < distance(from, best) ? tile : best), tiles[0])
}
