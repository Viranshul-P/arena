// Made-up bots for the tests that look for copies.

/** Goes to the nearest food. */
export const hungry = `function act(state) {
  const mine = state.snakes.find((s) => s.id === state.you)
  const head = mine.body[0]
  const options = [
    { name: 'up', x: head.x, y: head.y - 1 },
    { name: 'down', x: head.x, y: head.y + 1 },
    { name: 'left', x: head.x - 1, y: head.y },
    { name: 'right', x: head.x + 1, y: head.y },
  ]
  let choice = null
  let closest = 1000
  for (const option of options) {
    if (!allowed(option, state)) continue
    for (const snack of state.food) {
      const steps = Math.abs(snack.x - option.x) + Math.abs(snack.y - option.y)
      if (steps < closest) {
        closest = steps
        choice = option.name
      }
    }
    if (choice === null) choice = option.name
  }
  return choice || mine.direction
}
function allowed(p, state) {
  const area = state.nextSafe
  if (p.x < area.minX || p.x > area.maxX) return false
  if (p.y < area.minY || p.y > area.maxY) return false
  for (const wall of state.walls) if (wall.x === p.x && wall.y === p.y) return false
  for (const snake of state.snakes) for (const part of snake.body) if (part.x === p.x && part.y === p.y) return false
  return true
}`

/** `hungry` with new names, comments, spacing, brackets and semicolons. */
export const disguised = `// My own bot!!
function act(o) {
  let snek = (o.snakes.find((q) => (q.id === o.you))); let nose = snek.body[0];
  /* where can I go */
  let ways = [{ name: 'up', x: nose.x, y: nose.y - 1 }, { name: 'down', x: nose.x, y: nose.y + 1 },
    { name: 'left', x: nose.x - 1, y: nose.y }, { name: 'right', x: nose.x + 1, y: nose.y }];
  let pick = null; let record = 1000;
  for (let way of ways) {
    if (!fine(way, o)) { continue; }
    for (let apple of o.food) {
      let far = Math.abs(apple.x - way.x) + Math.abs(apple.y - way.y);
      if (far < record) { record = far; pick = way.name; }
    }
    if (pick === null) { pick = way.name; }
  }
  return pick || snek.direction;
}
function fine(t, o) {
  let zone = o.nextSafe;
  if (t.x < zone.minX || t.x > zone.maxX) { return false; }
  if (t.y < zone.minY || t.y > zone.maxY) { return false; }
  for (let brick of o.walls) { if (brick.x === t.x && brick.y === t.y) { return false; } }
  for (let other of o.snakes) { for (let bit of other.body) { if (bit.x === t.x && bit.y === t.y) { return false; } } }
  return true;
}`

/** Also goes to the nearest food, but somebody else wrote it. */
export const alsoHungry = `const dirs = [['up', 0, -1], ['right', 1, 0], ['down', 0, 1], ['left', -1, 0]]
function act(o) {
  const me = o.snakes.filter(function (s) { return s.id == o.you })[0]
  const hx = me.body[0].x, hy = me.body[0].y
  const grid = {}
  o.walls.forEach((w) => { grid[w.x + '_' + w.y] = 1 })
  o.snakes.forEach((s) => s.body.forEach((b) => { grid[b.x + '_' + b.y] = 1 }))
  let target = null, min = 1e9
  for (let i = 0; i < o.food.length; i++) {
    const d = Math.abs(o.food[i].x - hx) + Math.abs(o.food[i].y - hy)
    if (d < min) { min = d; target = o.food[i] }
  }
  const { minX, maxX, minY, maxY } = o.nextSafe
  const ok = dirs.filter((d) => {
    const x = hx + d[1], y = hy + d[2]
    return !grid[x + '_' + y] && x >= minX && x <= maxX && y >= minY && y <= maxY
  })
  if (!ok.length || !target) return ok.length ? ok[0][0] : 'up'
  const left = (d) => Math.abs(hx + d[1] - target.x) + Math.abs(hy + d[2] - target.y)
  return ok.sort((p, q) => left(p) - left(q))[0][0]
}`
