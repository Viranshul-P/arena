// Walks off its land and turns right every SIDE steps until it is home again. TRY THIS: change SIDE.
const SIDE = 4
const RIGHT = { up: 'right', right: 'down', down: 'left', left: 'up' }
let steps = 0
let last = ''

function act({ you, players, land }) {
  const { x, y, direction } = players[you]
  const stuck = last === `${x},${y}` // it walked into the edge of the board
  last = `${x},${y}`
  steps = land[y][x] === String(you) ? 0 : steps + 1
  return stuck || steps % SIDE === SIDE - 1 ? RIGHT[direction] : direction
}
