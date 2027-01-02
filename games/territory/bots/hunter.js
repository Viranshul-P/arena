// Hunter: goes for the nearest trail it can cut. Without one, it claims small squares.
const MOVES = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }
const BACK = { up: 'down', down: 'up', left: 'right', right: 'left' }
const RANGE = 8
const SIDE = 3

function act({ you, players, land, trails }) {
  const id = String(you)
  const me = players[you]
  const moves = Object.keys(MOVES).filter((move) => {
    const tile = trails[me.y + MOVES[move][1]]?.[me.x + MOVES[move][0]]
    return tile !== undefined && tile !== id && move !== BACK[me.direction]
  })
  const towards = ({ x, y }) => {
    const after = (move) => Math.abs(x - me.x - MOVES[move][0]) + Math.abs(y - me.y - MOVES[move][1])
    return moves.sort((a, b) => after(a) - after(b))[0] ?? me.direction
  }

  const trail = trails.join('').split(id).length - 1
  const prey = trail < 2 * RANGE && nearest(trails, RANGE, (tile) => tile !== id && tile !== '.')
  if (prey) return towards(prey)
  if (trail === 0) return towards(nearest(land, land.length, (tile) => tile !== id) ?? me)
  // Three steps out, a turn, and home again.
  if (trail === SIDE) return moves.find((move) => move !== me.direction) ?? me.direction
  if (trail < 2 * SIDE && moves.includes(me.direction)) return me.direction
  return towards(nearest(land, 2 * land.length, (tile) => tile === id))

  /** Looks in growing rings around this bot, so a tile that is close is found quickly. */
  function nearest(rows, range, wanted) {
    for (let far = 1; far <= range; far++) {
      for (let dx = -far; dx <= far; dx++) {
        const dy = far - Math.abs(dx)
        for (const y of [me.y - dy, me.y + dy]) {
          const tile = rows[y]?.[me.x + dx]
          if (tile !== undefined && wanted(tile)) return { x: me.x + dx, y }
        }
      }
    }
  }
}
