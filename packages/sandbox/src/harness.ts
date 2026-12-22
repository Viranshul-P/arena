/**
 * Runs inside QuickJS before the bot's code. It is a string because it must never run in the host.
 * A bot can only damage its own copy, and the host checks the type and size of everything it returns.
 */
export const harness = `function (seed) {
  const { parse, stringify } = JSON
  const MAX_LINES = 20
  let lines = []
  let act = null

  const text = (value) => {
    if (typeof value === 'string') return value
    if (value instanceof Error) return value.name + ': ' + value.message
    return stringify(value) ?? String(value)
  }
  const log = (...args) => {
    if (lines.length < MAX_LINES) lines.push(args.map(text).join(' ').slice(0, 300))
  }
  globalThis.console = { log, info: log, warn: log, error: log, debug: log }

  // Every match gives the bot the same dice (mulberry32) and a clock that never moves.
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let t = seed
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  globalThis.Date = class Date {
    static now() { return 0 }
    getTime() { return 0 }
    valueOf() { return 0 }
    toISOString() { return '1970-01-01T00:00:00.000Z' }
    toString() { return this.toISOString() }
  }

  const describe = (error) => {
    // QuickJS throws null when there is no memory left to build an error.
    if (error === null) return 'Crashed, probably out of memory'
    const line = /bot\\.js:(\\d+)/.exec((error && error.stack) || '')
    return text(error).slice(0, 300) + (line ? ' (line ' + line[1] + ')' : '')
  }
  const turn = (observation) => {
    lines = []
    let reply
    try {
      const action = act(parse(observation))
      reply = action && typeof action.then === 'function'
        ? { error: 'act() must return its move directly, so it cannot be async' }
        : { action }
    } catch (error) {
      reply = { error: describe(error) }
    }
    if (lines.length > 0) reply.logs = lines
    if (reply.action === undefined && !reply.error) reply.error = 'act() returned nothing. Did you forget a return?'
    return stringify(reply)
  }
  return { describe, turn, use: (f) => { act = f } }
}`
