import { expect, test } from 'vitest'
import { createBot, LIMITS, loadQuickJS } from '../src/index.ts'

const quickjs = await loadQuickJS()
/** Runs a bot for some turns and returns its replies. */
function play(code: string, turns = 1, seed = 1) {
  const bot = createBot(quickjs, code, seed)
  const replies = Array.from({ length: turns }, (_, turn) => bot.act(JSON.stringify({ turn })))
  bot.dispose()
  return replies
}
const returning = (expression: string) => play(`function act(o) { return ${expression} }`)[0]

test('a bot gets the observation and can remember things between turns', () => {
  expect(play('let n = 10; const act = (o) => n++ + o.turn', 3)).toEqual([{ action: 10 }, { action: 12 }, { action: 14 }])
})

test('an infinite loop is stopped, and the bot can still play its next turn', () => {
  const [first, second] = play('function act(o) { while (o.turn === 0); return "up" }', 2)
  expect(first).toEqual({ error: expect.stringContaining('Took too long') })
  expect(second).toEqual({ action: 'up' })
  expect(play('while (true);')[0]).toEqual({ error: expect.stringContaining('Took too long') })
  expect(play('function act() { while (true) try { while (true); } catch {} }')[0]).toEqual({
    error: expect.stringContaining('Took too long'),
  })
})

test('the budget counts work, not time, so it runs out at the same step every run', () => {
  const code = 'let n = 0; function act(o) { if (o.turn) return n; while (true) n++ }'
  const [a, b] = [play(code, 2), play(code, 2)]
  expect(a[1]).toEqual({ action: expect.any(Number) })
  expect(a).toEqual(b)
})

test.each([
  ['strings', 'a.push("x".repeat(1000) + a.length)'],
  ['buffers', 'a.push(new Uint8Array(100000))'],
  ['objects', 'a.push({})'],
])('a memory bomb made of %s is contained', async (_, grow) => {
  const own = await loadQuickJS()
  const bot = createBot(own, `function act() { const a = []; while (true) ${grow} }`, 1)
  expect(bot.act('{}')).toEqual({ error: expect.stringMatching(/out of memory/) })
  expect(own.getWasmMemory().buffer.byteLength).toBeLessThanOrEqual(LIMITS.memoryBytes)
  bot.dispose()
})

test('there is no way out to the network, files or the host', () => {
  const names = ['fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts', 'postMessage', 'self', 'window', 'require', 'process', 'setTimeout', 'std', 'os', 'module', 'performance']
  expect(returning(`${JSON.stringify(names)}.filter((n) => n in globalThis)`)).toEqual({ action: [] })
  expect(returning('fetch("https://example.com")')).toEqual({ error: expect.stringContaining("'fetch' is not defined") })
  expect(play('import fs from "fs"; function act() {}')[0]).toEqual({ error: expect.stringContaining('SyntaxError') })
  expect(
    play('let r = "waiting"; import("fs").then(() => (r = "loaded")); function act() { return r }', 2)[1],
  ).toEqual({ action: 'waiting' })
  // The classic escape: climb from an object the host made to the host's Function.
  expect(returning('o.constructor.constructor("return typeof process + typeof fetch")()')).toEqual({
    action: 'undefinedundefined',
  })
})

test('dice and clock are the same on every machine', () => {
  const dice = 'function act() { return [Math.random(), Math.random()] }'
  expect(play(dice, 2, 5)).toEqual(play(dice, 2, 5))
  expect(play(dice, 1, 5)).not.toEqual(play(dice, 1, 6))
  expect(returning('[Date.now(), new Date().getTime(), new Date(2020, 1).toString(), typeof new Date().getHours]')).toEqual(
    { action: [0, 0, '1970-01-01T00:00:00.000Z', 'undefined'] },
  )
  expect(returning('typeof new Date().constructor.prototype.constructor.parse')).toEqual({ action: 'undefined' })
})

test('mistakes come back as messages a beginner can use', () => {
  expect(play('function act(o) {\n  return o.snake.body\n}')[0]).toEqual({ error: expect.stringMatching(/TypeError.*\(line 2\)/) })
  expect(play('function act( {')[0]).toEqual({ error: expect.stringMatching(/SyntaxError.*\(line 1\)/) })
  expect(play('const x = 1')[0]).toEqual({ error: expect.stringContaining('no act() function') })
  expect(play('function act() { "up" }')[0]).toEqual({ error: expect.stringContaining('forget a return') })
  expect(play('async function act() { return "up" }')[0]).toEqual({ error: expect.stringContaining('cannot be async') })
  expect(play('/*' + 'x'.repeat(LIMITS.codeBytes) + '*/')[0]).toEqual({ error: expect.stringContaining('100 KB') })
})

test('hostile replies cannot run outside the budget or flood the host', () => {
  expect(returning('({ toJSON() { while (true); } })')).toEqual({ error: expect.stringContaining('Took too long') })
  expect(returning('new Proxy({}, { ownKeys() { while (true); } })')).toEqual({
    error: expect.stringContaining('Took too long'),
  })
  expect(returning('"x".repeat(1e6)')).toEqual({ error: expect.stringContaining('too large') })
  expect(play('function act() { throw { get stack() { while (true); } } }')[0]).toEqual({
    error: expect.stringContaining('Took too long'),
  })
  // Breaking the built-ins the harness uses only hurts the bot itself.
  const [broken] = play('String.prototype.slice = Array.prototype.push = () => ({}); JSON.stringify = null; function act() { throw 1 }')
  expect(broken).toHaveProperty('error')
})

test('console.log is captured, and capped', () => {
  const [reply] = play('function act(o) { for (let i = 0; i < 99; i++) console.log("turn", o, i); return 1 }')
  expect(reply!.logs).toHaveLength(20)
  expect(reply!.logs![0]).toBe('turn {"turn":0} 0')
})

test('a recursive flood fill of a whole board fits in the stack', () => {
  const [reply] = play(`function act() {
    const seen = new Set()
    const fill = (x, y) => {
      if (x < 0 || y < 0 || x > 16 || y > 16 || seen.has(y * 17 + x)) return
      seen.add(y * 17 + x)
      fill(x + 1, y); fill(x - 1, y); fill(x, y + 1); fill(x, y - 1)
    }
    fill(8, 8)
    return seen.size
  }`)
  expect(reply).toEqual({ action: 289 })
})

test('turn ticks repeat with the same seed and stop at the budget', () => {
  function sample() {
    const bot = createBot(quickjs, 'function act(o) { let n = 0; while (n < o.limit) n++; return n }', 42)
    const ticks = [30000, 0, 5000000].map((limit) => {
      bot.act(JSON.stringify({ limit }))
      return bot.lastTurnTicks
    })
    bot.dispose()
    return ticks
  }
  const ticks = sample()
  expect(sample()).toEqual(ticks)
  expect(ticks[0]).toBeGreaterThan(0)
  expect(ticks[1]).toBe(0)
  expect(ticks[2]).toBe(LIMITS.turnTicks)
})
