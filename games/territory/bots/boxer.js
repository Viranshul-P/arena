// Boxer: looks for the best small rectangle that it can finish before anyone reaches its trail.
const MOVES = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }
const BACK = { up: 'down', down: 'up', left: 'right', right: 'left' }
const SIDES = { up: ['left', 'right'], down: ['left', 'right'], left: ['up', 'down'], right: ['up', 'down'] }
const MAX_SIDE = 5
let plan = []

function act({ you, players, land, trails }) {
  const id = String(you)
  const me = players[you]
  const rivals = players.filter((p, i) => i !== you && !p.out)
  const isMine = (x, y) => land[y]?.[x] === id
  // Still on the way around. Being home again means the rectangle is done, or that somebody cut it.
  if (plan.length > 0 && !isMine(me.x, me.y)) return plan.shift()

  let best = { score: 0, moves: [] }
  for (const out of Object.keys(MOVES)) {
    // Every rectangle starts by stepping off its own land.
    if (out === BACK[me.direction] || isMine(me.x + MOVES[out][0], me.y + MOVES[out][1])) continue
    for (const side of SIDES[out]) {
      for (let far = 1; far <= MAX_SIDE; far++) {
        for (let wide = 1; wide <= MAX_SIDE; wide++) {
          if (!isMine(me.x + MOVES[side][0] * wide, me.y + MOVES[side][1] * wide)) continue
          const moves = [...Array(far).fill(out), ...Array(wide).fill(side), ...Array(far).fill(BACK[out])]
          const score = gain(moves)
          if (score > best.score) best = { score, moves }
        }
      }
    }
  }
  plan = best.moves
  return plan.shift() ?? towardsBorder()

  /** New tiles per move, or 0 if the path leaves the board or can be cut. */
  function gain(moves) {
    let { x, y } = me
    const path = moves.map((move) => ({ x: (x += MOVES[move][0]), y: (y += MOVES[move][1]) }))
    const isSafe = path.every((p) => {
      const onBoard = trails[p.y]?.[p.x] !== undefined && trails[p.y][p.x] !== id
      return onBoard && rivals.every((r) => Math.abs(r.x - p.x) + Math.abs(r.y - p.y) > moves.length)
    })
    if (!isSafe) return 0
    const xs = [me.x, ...path.map((p) => p.x)]
    const ys = [me.y, ...path.map((p) => p.y)]
    let tiles = 0
    for (let j = Math.min(...ys); j <= Math.max(...ys); j++) {
      for (let i = Math.min(...xs); i <= Math.max(...xs); i++) if (!isMine(i, j)) tiles++
    }
    return tiles / moves.length
  }

  /** Through its own land towards the nearest tile that is not its own. */
  function towardsBorder() {
    const steps = Object.keys(MOVES).filter((m) => m !== BACK[me.direction] && isMine(me.x + MOVES[m][0], me.y + MOVES[m][1]))
    const depth = (move) => {
      let n = 1
      while (isMine(me.x + MOVES[move][0] * n, me.y + MOVES[move][1] * n)) n++
      return trails[me.y + MOVES[move][1] * n]?.[me.x + MOVES[move][0] * n] === undefined ? 99 : n
    }
    return steps.sort((a, b) => depth(a) - depth(b))[0] ?? me.direction
  }
}
