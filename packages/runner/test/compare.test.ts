import { createRng, randInt } from '@arena/engine'
import { expect, test } from 'vitest'
import { compareBots, matchingLines } from '../src/compare.ts'
import { loadBot } from '../src/index.ts'

const starter = loadBot('starter').code
const compare = (...codes: string[]) => compareBots(codes.map((code, id) => ({ id, code })), [starter])

/** Goes to the nearest food. */
const hungry = `function act(state) {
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
const disguised = `// My own bot!!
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
const alsoHungry = `const dirs = [['up', 0, -1], ['right', 1, 0], ['down', 0, 1], ['left', -1, 0]]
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

const grow = (end: string, more = '') => {
  const grown = starter.replace("  return safeMoves[0] ?? 'up'", end) + more
  expect(grown).not.toBe(starter)
  return grown
}
const centred = grow(
  `  const { minX, maxX, minY, maxY } = observation.nextSafe
  const middle = { x: Math.floor((minX + maxX) / 2), y: Math.floor((minY + maxY) / 2) }
  safeMoves.sort((a, b) => distance(step(head, a), middle) - distance(step(head, b), middle))
  const quiet = safeMoves.filter((move) => countWalls(step(head, move), observation) < 2)
  return quiet[0] ?? safeMoves[0] ?? me.direction`,
  `
function countWalls(tile, observation) {
  let total = 0
  for (const wall of observation.walls) if (distance(wall, tile) === 1) total++
  return total
}`,
)
const hunter = grow(
  `  const prey = observation.snakes.filter((s) => s.id !== me.id && s.length < me.length)
  if (prey.length > 0 && observation.turn > 15) {
    const target = prey.map((s) => s.body[0]).reduce((p, q) => (distance(p, head) < distance(q, head) ? p : q))
    safeMoves.sort((a, b) => distance(step(head, a), target) - distance(step(head, b), target))
  } else {
    const exits = {}
    for (const m of safeMoves) exits[m] = Object.keys(MOVES).filter((n) => isFree(step(step(head, m), n), observation)).length
    safeMoves.sort((a, b) => exits[b] - exits[a])
  }
  return safeMoves[0] ?? 'up'`,
)

test('an exact copy is reported', () => {
  expect(compare(hungry, alsoHungry, hungry)).toEqual({ pairs: [{ a: 0, b: 2, score: 1 }], tooShort: [], unreadable: [] })
})

test('new names, comments, spacing, brackets and semicolons do not hide a copy', () => {
  expect(compare(hungry, disguised).pairs).toMatchObject([{ a: 0, b: 1, score: 1 }])
})

test('changing only the numbers does not hide a copy', () => {
  const tuned = hungry.replace(/\d+/g, (n) => String(Number(n) + 7))
  expect(compare(hungry, tuned).pairs).toMatchObject([{ score: 1 }])
})

test('a few extra statements do not hide a copy', () => {
  const edited = disguised
    .replace('let pick', 'let unused = [1, 2].length; let pick')
    .replace('let far', 'if (unused > 5) unused--; let far')
    .replace('return true', 'zone = null; return true')
  const { pairs } = compare(hungry, edited)
  expect(pairs).toHaveLength(1)
  expect(pairs[0]!.score).toBeLessThan(1)
})

test('code around a copy does not hide it, and the matching lines point at the copy', () => {
  const both = `${alsoHungry.replace('act', 'plan')}\n${hungry}`
  expect(compare(both, hungry).pairs).toMatchObject([{ score: 1 }])
  const before = alsoHungry.split('\n').length
  const found = matchingLines(both, hungry, [starter])
  expect(found.length).toBeGreaterThan(0)
  for (const { a, b } of found) expect(a).toEqual([b[0] + before, b[1] + before])
  const covered = found.reduce((total, { b }) => total + b[1] - b[0] + 1, 0)
  expect(covered / hungry.split('\n').length).toBeGreaterThan(0.75)
})

test('matching lines count from 1', () => {
  const oneLine = disguised.replace(/^\/\/.*$/m, '').replaceAll('\n', ' ')
  expect(matchingLines(oneLine, `\n\n${oneLine}`, [starter])).toEqual([{ a: [1, 1], b: [3, 3] }])
})

test('the same idea written by two people is not reported', () => {
  expect(compare(hungry, alsoHungry, loadBot('greedy').code)).toEqual({ pairs: [], tooShort: [], unreadable: [] })
})

test('house bots are not reported, although they start with the same lines', () => {
  const house = ['random', 'greedy', 'flood', 'hermit'].map((id) => loadBot(id).code)
  expect(compare(...house)).toEqual({ pairs: [], tooShort: [], unreadable: [] })
})

test('two bots that grew out of the starter are not reported, but a copy of one is', () => {
  expect(compare(centred, hunter)).toEqual({ pairs: [], tooShort: [], unreadable: [] })
  expect(compare(centred, hunter, centred).pairs).toMatchObject([{ a: 0, b: 2, score: 1 }])
})

test('a bot that hardly changed the starter is too short to judge', () => {
  const hinted = starter.replace('// const food', 'const food').replace('// safeMoves.sort', 'safeMoves.sort')
  expect(compare(starter, starter, hinted, hinted, '')).toEqual({ pairs: [], tooShort: [0, 1, 2, 3, 4], unreadable: [] })
})

test('code that anyone may use does not count', () => {
  const bots = [0, 1].map((id) => ({ id, code: hungry }))
  expect(compareBots(bots, [starter, hungry])).toEqual({ pairs: [], tooShort: [0, 1], unreadable: [] })
})

test('a bot that cannot be read is listed, and the others are still compared', () => {
  const deep = `${'['.repeat(50_000)}${']'.repeat(50_000)}`
  const long = `x = ${'1 + '.repeat(25_000)}1`
  const { pairs, unreadable } = compare('function act( {', hungry, deep, long, hungry)
  expect(unreadable).toEqual([0, 2, 3])
  expect(pairs).toMatchObject([{ a: 1, b: 4, score: 1 }])
})

test('500 bots take less than a minute, and the one copy is found', () => {
  const rng = createRng(1)
  const pick = (items: string[]) => items[randInt(rng, items.length)]!
  const value = (depth: number): string => {
    if (depth === 0) return pick(['x', 'me.length', '3', 'food[0]', "'up'", 'size(tile)'])
    const [p, q] = [value(depth - 1), value(depth - 1)]
    return pick([`${p} + ${q}`, `far(${p}, ${q})`, `(${p} ? ${q} : 1)`, `[${p}, ${q}]`, `${p} < ${q}`, `{ p: ${p} }.p`, `!${q}`])
  }
  const line = () => pick([`let a = ${value(3)}`, `if (${value(2)}) b = ${value(2)}`, `for (const c of ${value(1)}) d(${value(2)})`])
  const invent = () => `function act() {\n${Array.from({ length: 80 }, () => `{ ${line()} }`).join('\n')}\n}`
  const bots = Array.from({ length: 499 }, (_, id) => ({ id, code: invent() }))
  bots.push({ id: 499, code: bots[7]!.code.replaceAll('tile', 'spot') })
  const start = performance.now()
  expect(compareBots(bots, [starter])).toEqual({ pairs: [{ a: 7, b: 499, score: 1 }], tooShort: [], unreadable: [] })
  expect(performance.now() - start).toBeLessThan(60_000)
}, 90_000)
