import { matchCount } from './matchCount.ts'
import { readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import { playReplay } from '@arena/engine'
import { games as allGames } from '@arena/games'
import type { BotSource } from '@arena/sandbox'
import { snakeRoyale, type State } from '@arena/snake-royale'
import { createHost, loadBot } from './index.ts'

const HELP = `Usage: pnpm match [bots...] [--game snake-royale] [--games 1] [--seed 1] [--save replay.json] [--json]

A bot is a path to a .js file, starter, or a house bot:
${allGames.map((g) => `  ${g.rules.id}: ${g.houseBots.map((b) => b.id).join(', ')}`).join('\n')}
Empty seats are filled with house bots.

  pnpm match my-bots/snake.js                     one match, turn by turn result
  pnpm match my-bots/snake.js greedy --games 100  win rates over 100 matches
  pnpm --silent match starter flood --json        one JSON object, for scripts`

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    game: { type: 'string', default: snakeRoyale.id },
    games: { type: 'string', default: '1' },
    seed: { type: 'string', default: '1' },
    save: { type: 'string' },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
})
const games = Number(values.games)
const seed = Number(values.seed)
const entry = allGames.find((g) => g.rules.id === values.game)
if (!entry || values.help || !Number.isInteger(games) || games < 1 || !Number.isInteger(seed) || positionals.length > entry.rules.players) {
  console.log(HELP)
  process.exit(values.help ? 0 : 1)
}
const { rules, houseBots } = entry

const builtIn = new Set<string>([...houseBots.map((b) => b.id), 'starter'])
// pnpm runs this from packages/runner, but paths are relative to where the user typed the command.
if (process.env.INIT_CWD) process.chdir(process.env.INIT_CWD)
const names = [...positionals]
while (names.length < rules.players) names.push(houseBots[names.length % houseBots.length]!.id)
const bots = names.map((name): BotSource =>
  builtIn.has(name)
    ? loadBot(name, rules.id)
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
      const outcome = await host.run({ game: rules.id, seed: seed + next++, bots })
      if (outcome.status === 'void') {
        voids++
        if (!values.json) console.log(`Void: ${outcome.reason} (${outcome.player === null ? 'unknown' : bots[outcome.player]!.name})`)
        continue
      }
      const { replay, strikes } = outcome.report
      replay.result.places.forEach((place, i) => place === 1 && wins[i]!++)
      turns += replay.actions.length
      const last: unknown = playReplay(rules, replay).at(-1)
      if (rules === snakeRoyale) for (const s of (last as State).snakes) if (s.death) deaths[s.death.cause] = (deaths[s.death.cause] ?? 0) + 1
      if (games === 1) {
        if (!values.json) {
          for (const s of strikes) console.log(`Turn ${s.turn}, ${bots[s.player]!.name}: ${s.reason}`)
          console.log(`Final hash ${replay.hashes.at(-1)}`)
        }
        if (values.save) writeFileSync(values.save, JSON.stringify(replay))
      }
    }
    host.close()
  }),
)

const played = games - voids
const averageTurns = Math.round(turns / Math.max(1, played))
if (values.json) {
  const seats = bots.map((b, i) => ({ seat: i + 1, bot: b.name, wins: wins[i] }))
  console.log(JSON.stringify({ seats, matches: played, voids, averageTurns, seed }))
} else {
  console.table(bots.map((b, i) => ({ seat: i + 1, bot: b.name, wins: wins[i], 'win %': Math.round((100 * wins[i]!) / Math.max(1, played)) })))
  console.log(`${matchCount(played, voids)}, ${averageTurns} turns on average, ${Math.round(performance.now() - started)} ms`)
  if (rules === snakeRoyale) console.log('Deaths:', deaths)
}
