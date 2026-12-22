import { readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import type { BotSource } from '@arena/sandbox'
import { houseBots, snakeRoyale, type HouseBotId, type State } from '@arena/snake-royale'
import { playReplay, type Replay } from '@arena/engine'
import { createHost, loadBot } from './index.ts'

const HELP = `Usage: pnpm match [bots...] [--games 1] [--seed 1] [--save replay.json]

A bot is a path to a .js file, or one of: ${houseBots.map((b) => b.id).join(', ')}, starter.
Empty seats are filled with house bots.

  pnpm match my-bot.js                     one match, turn by turn result
  pnpm match my-bot.js greedy --games 100  win rates over 100 matches`

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    games: { type: 'string', default: '1' },
    seed: { type: 'string', default: '1' },
    save: { type: 'string' },
    help: { type: 'boolean', default: false },
  },
})
const games = Number(values.games)
const seed = Number(values.seed)
if (values.help || !Number.isInteger(games) || games < 1 || !Number.isInteger(seed) || positionals.length > 4) {
  console.log(HELP)
  process.exit(values.help ? 0 : 1)
}

const builtIn = new Set<string>([...houseBots.map((b) => b.id), 'starter'])
// pnpm runs this from packages/runner, but paths are relative to where the user typed the command.
if (process.env.INIT_CWD) process.chdir(process.env.INIT_CWD)
const fillers: HouseBotId[] = ['random', 'greedy', 'flood']
const names = [...positionals]
while (names.length < snakeRoyale.players) names.push(fillers[names.length % fillers.length]!)
const bots = names.map((name): BotSource =>
  builtIn.has(name)
    ? loadBot(name as HouseBotId)
    : { name: basename(name, '.js').slice(0, 40), code: readFileSync(name, 'utf8') },
)

const wins = bots.map(() => 0)
const deaths: Record<string, number> = {}
let turns = 0
let voids = 0
let next = 0
const started = performance.now()
await Promise.all(
  Array.from({ length: Math.min(games, Math.max(1, availableParallelism() - 2)) }, async () => {
    const host = createHost()
    while (next < games) {
      const outcome = await host.run({ game: snakeRoyale.id, seed: seed + next++, bots })
      if (outcome.status === 'void') {
        voids++
        console.log(`Void: ${outcome.reason} (${outcome.player === null ? 'unknown' : bots[outcome.player]!.name})`)
        continue
      }
      const { replay, strikes } = outcome.report
      replay.result.places.forEach((place, i) => place === 1 && wins[i]!++)
      turns += replay.actions.length
      const states: State[] = playReplay(snakeRoyale, replay as Replay<'up'>)
      for (const s of states.at(-1)!.snakes) if (s.death) deaths[s.death.cause] = (deaths[s.death.cause] ?? 0) + 1
      if (games === 1) {
        for (const s of strikes) console.log(`Turn ${s.turn}, ${bots[s.player]!.name}: ${s.reason}`)
        console.log(`Final hash ${replay.hashes.at(-1)}`)
        if (values.save) writeFileSync(values.save, JSON.stringify(replay))
      }
    }
    host.close()
  }),
)

const played = games - voids
console.table(bots.map((b, i) => ({ seat: i + 1, bot: b.name, wins: wins[i], 'win %': Math.round((100 * wins[i]!) / Math.max(1, played)) })))
console.log(`${played} matches, ${Math.round(turns / Math.max(1, played))} turns on average, ${Math.round(performance.now() - started)} ms`)
console.log('Deaths:', deaths)
