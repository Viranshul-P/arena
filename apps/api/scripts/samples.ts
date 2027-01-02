/** Made-up entrants for local development. They are marked as samples everywhere and never exist in production. */
import type { D1Database } from '@cloudflare/workers-types'
import { loadBot } from '@arena/runner'
import { DEFAULT_GAME, type Env } from '../src/env.ts'
import { submit } from '../src/players.ts'

function swap(code: string, ...pairs: [string, string][]): string {
  for (const [from, to] of pairs) {
    if (!code.includes(from)) throw new Error(`Sample bots are out of date: "${from}" is gone`)
    code = code.replace(from, to)
  }
  return code
}

const starter = loadBot('starter').code
const greedy = loadBot('greedy').code
const flood = loadBot('flood').code
const sampleBots = [
  starter,
  swap(starter, ['// const food =', 'const food ='], ['// safeMoves.sort', 'safeMoves.sort']),
  swap(greedy, ['Math.min(99,', 'Math.random() * 2 + Math.min(99,']),
  swap(greedy, ['bestDistance = Infinity', 'bestDistance = 1e9'], ['Math.min(99,', '-Math.min(9, Math.abs(8 - x)) + Math.min(99,']),
  swap(flood, ['? -150 : 15', '? -5 : 15']),
  swap(flood, ['score -= far(centre)', 'score += far(centre)']),
  swap(flood, ['...food.map(far)) * 2', '...food.map(far)) * 6']),
  swap(flood, ['? -150 : 15', '? -300 : 60']),
]

export async function addSamples(env: Env): Promise<void> {
  const db: D1Database = env.DB
  for (const [i, code] of sampleBots.entries()) {
    const name = `Sample ${i + 1}`
    const added = await db
      .prepare("INSERT OR IGNORE INTO users (kind, login, name, created_at) VALUES ('sample', ?, ?, ?) RETURNING id")
      .bind(`sample.${i + 1}`, name, Date.now())
      .first<{ id: number }>()
    if (added) await submit(env, added.id, DEFAULT_GAME, code)
  }
}
