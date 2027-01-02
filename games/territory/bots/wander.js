// Wander: any safe move. Once its trail is long, only moves that bring it closer to home.
const MOVES = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }
const BACK = { up: 'down', down: 'up', left: 'right', right: 'left' }
const LONG = 6

function act({ you, players, land, trails }) {
  const id = String(you)
  const me = players[you]
  const safe = Object.keys(MOVES).filter((move) => {
    const tile = trails[me.y + MOVES[move][1]]?.[me.x + MOVES[move][0]]
    return tile !== undefined && tile !== id && move !== BACK[me.direction]
  })
  const any = safe[Math.floor(Math.random() * safe.length)] ?? me.direction
  if (trails.join('').split(id).length - 1 < LONG) return any

  let home = { far: Infinity }
  for (let y = 0; y < land.length; y++) {
    for (let x = land[y].indexOf(id); x !== -1; x = land[y].indexOf(id, x + 1)) {
      const far = Math.abs(x - me.x) + Math.abs(y - me.y)
      if (far < home.far) home = { x, y, far }
    }
  }
  const closer = (move) => Math.abs(home.x - me.x - MOVES[move][0]) + Math.abs(home.y - me.y - MOVES[move][1]) < home.far
  return safe.find(closer) ?? any
}
