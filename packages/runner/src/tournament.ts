/**
 * An offline tournament for a folder of bot files. No accounts and no network: one laptop reads
 * every .js file, plays the rounds and prints the table.
 *
 *   pnpm tournament bots/ --rounds 20 --save replays/
 *
 * File names are sorted before ids are assigned and the round is planned, because readdir does not
 * promise an order. Scheduling and scoring reuse planRound/rateRound, so the points mean the same
 * as on the ladder. playLadder in ./ladder.ts is the same flow against the API.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { NEW_RATING, planRound, points, rateRound, type Entrant, type MatchResult } from '@arena/rating'
import type { BotSource } from '@arena/sandbox'
import { houseBots, snakeRoyale } from '@arena/snake-royale'
import { createHost, loadBot } from './index.ts'

/** The issue's example event runs 20 rounds when the flag is omitted. */
export const DEFAULT_ROUNDS = 20
/** A bot name is a file name; keep table cells short, as the match CLI does. */
const NAME_LENGTH = 40
/** A bot can put anything into an error, so only the start of it is kept. */
const REASON_LENGTH = 200

const clip = (value: unknown) => String(value).slice(0, REASON_LENGTH)

export interface TournamentOptions {
  /** Folder that holds the .js bot files. */
  folder: string
  rounds?: number
  /** Any string. The same folder and seed always give the same table. */
  seed?: string
  /** When set, every finished replay is written into this folder. */
  save?: string
  /** Worker lanes. Tests lower this. */
  width?: number
  /** Per-bot thinking time in a worker. Tests lower this so a stall voids quickly. */
  hostTimeoutMs?: number
}

export interface TournamentBotInfo {
  id: number
  name: string
  /** File name inside the folder, or null for a house-bot filler. */
  file: string | null
  house: boolean
}

export interface TournamentRow {
  rank: number
  id: number
  bot: string
  house: boolean
  /** Rated matches: finished matches plus void matches charged to this bot. */
  played: number
  wins: number
  points: number
  /** Void matches this bot caused. */
  broken: number
  mu: number
  sigma: number
}

export interface TournamentReplayInfo {
  round: number
  match: number
  file: string
}

export interface TournamentResult {
  folder: string
  seed: string
  rounds: number
  plannedMatches: number
  /** Matches with a winner, not void and not a worker failure. */
  playedMatches: number
  voidMatches: number
  /** Matches whose worker rejected; they are skipped by the rating. */
  failedMatches: number
  saveDir: string | null
  bots: TournamentBotInfo[]
  table: TournamentRow[]
  replays: TournamentReplayInfo[]
  /** One short line per problem match, so a broken bot is visible after the table. */
  notes: string[]
}

interface LoadedBot extends TournamentBotInfo {
  code: string
}

interface BotStats {
  played: number
  wins: number
  broken: number
}

/**
 * Every .js file in the folder, sorted by name. Sorting here is what makes the table independent of
 * the order the operating system returns directory entries in.
 */
export function listBotFiles(folder: string): string[] {
  let files: string[]
  try {
    files = readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.js'))
      .map((entry) => entry.name)
      .sort()
  } catch (error) {
    throw new Error(`Cannot read bot folder ${folder}: ${clip(error)}`)
  }
  if (files.length === 0) throw new Error(`No .js bot files found in ${folder}`)
  return files
}

/** Reads the sorted files, then fills empty seats with house bots, as `pnpm match` does. */
export function loadTournamentBots(folder: string): { files: string[]; bots: LoadedBot[] } {
  const files = listBotFiles(folder)
  const bots: LoadedBot[] = files.map((file, id) => ({
    id,
    file,
    name: basename(file, '.js').slice(0, NAME_LENGTH),
    house: false,
    code: readFileSync(join(folder, file), 'utf8'),
  }))
  const fillers = Math.max(0, snakeRoyale.players - bots.length)
  for (let i = 0; i < fillers; i++) {
    const house = houseBots[i % houseBots.length]!
    bots.push({ id: bots.length, file: null, name: house.name, house: true, code: loadBot(house.id).code })
  }
  return { files, bots }
}

/** The round key carries the seed, the round and the sorted file names, so it is stable and specific. */
export function tournamentRoundKey(seed: string, files: readonly string[], round: number): string {
  return `tournament/${seed}/${round}/${files.join('|')}`
}

/** Runs `count` tasks a few at a time and keeps their results in index order, like the ladder pool. */
async function pool<T>(count: number, width: number, run: (index: number, lane: number) => Promise<T>): Promise<T[]> {
  const results = new Array<T>(count)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(width, count)) }, async (_, lane) => {
      while (next < count) {
        const index = next++
        results[index] = await run(index, lane)
      }
    }),
  )
  return results
}

interface PlayedMatch {
  result: MatchResult
  kind: 'done' | 'void' | 'error'
  replay: unknown
  note: string | null
  /** Entrant id charged with a void match, when the sandbox named the seat. */
  culpritId: number | null
}

/**
 * Plays every round. A bot that breaks a match only loses that match: the failure is recorded and
 * the other lanes keep going. A missing folder or an invalid --rounds still rejects before play.
 */
export async function runTournament(options: TournamentOptions): Promise<TournamentResult> {
  const rounds = options.rounds ?? DEFAULT_ROUNDS
  if (!Number.isInteger(rounds) || rounds < 1) throw new Error('--rounds has to be a whole number of at least 1')
  const seed = options.seed ?? '1'
  const folder = resolve(options.folder)
  const saveDir = options.save ? resolve(options.save) : null
  if (saveDir) mkdirSync(saveDir, { recursive: true })

  const { files, bots } = loadTournamentBots(folder)
  const byId = new Map(bots.map((bot) => [bot.id, bot]))
  const entrants: Entrant[] = bots.map((bot) => ({
    id: bot.id,
    house: bot.house,
    placement: false,
    mu: NEW_RATING.mu,
    sigma: NEW_RATING.sigma,
  }))
  const stats = new Map<number, BotStats>(bots.map((bot) => [bot.id, { played: 0, wins: 0, broken: 0 }]))

  const notes: string[] = []
  const replays: TournamentReplayInfo[] = []
  let plannedMatches = 0
  let playedMatches = 0
  let voidMatches = 0
  let failedMatches = 0

  const width = Math.max(1, options.width ?? Math.max(1, availableParallelism() - 2))
  const hosts = Array.from({ length: width }, () => createHost(options.hostTimeoutMs))
  try {
    for (let round = 0; round < rounds; round++) {
      const plan = planRound(tournamentRoundKey(seed, files, round), entrants, snakeRoyale.players)
      plannedMatches += plan.length

      const played = await pool(plan.length, width, async (index, lane): Promise<PlayedMatch> => {
        const planned = plan[index]!
        const requestBots: BotSource[] = planned.seats.map((id) => {
          const bot = byId.get(id)!
          return { name: bot.name, code: bot.code }
        })
        try {
          const outcome = await hosts[lane]!.run({ game: snakeRoyale.id, seed: planned.seed, bots: requestBots })
          if (outcome.status === 'done') {
            return {
              kind: 'done' as const,
              result: { seats: planned.seats, places: outcome.report.replay.result.places, culprit: null },
              replay: outcome.report.replay,
              note: null,
              culpritId: null,
            }
          }
          const seat = outcome.player !== null && planned.seats[outcome.player] !== undefined ? outcome.player : null
          return {
            kind: 'void' as const,
            result: { seats: planned.seats, places: null, culprit: seat },
            replay: null,
            note: outcome.reason,
            culpritId: seat === null ? null : planned.seats[seat]!,
          }
        } catch (error) {
          // The worker itself died. rateRound skips a match with places=null and culprit=null.
          return {
            kind: 'error' as const,
            result: { seats: planned.seats, places: null, culprit: null },
            replay: null,
            note: clip(error),
            culpritId: null,
          }
        }
      })

      const results: MatchResult[] = []
      for (let index = 0; index < played.length; index++) {
        const match = played[index]!
        results.push(match.result)

        if (match.kind === 'done') {
          playedMatches++
          if (saveDir && match.replay) {
            const file = `round-${String(round + 1).padStart(2, '0')}-match-${String(index + 1).padStart(3, '0')}.json`
            writeFileSync(join(saveDir, file), JSON.stringify(match.replay))
            replays.push({ round: round + 1, match: index + 1, file })
          }
          continue
        }

        if (match.kind === 'void') {
          voidMatches++
          if (match.culpritId !== null) {
            const stat = stats.get(match.culpritId)!
            stat.broken++
            notes.push(`Round ${round + 1}, match ${index + 1}: ${byId.get(match.culpritId)!.name} broke the match — ${match.note}`)
          } else {
            notes.push(`Round ${round + 1}, match ${index + 1}: a bot broke the match, but the sandbox could not name the seat — ${match.note}`)
          }
          continue
        }

        failedMatches++
        notes.push(`Round ${round + 1}, match ${index + 1}: the worker failed, so this match was skipped — ${match.note}`)
      }

      // Applied strictly in plan order, so the same outcomes always rate the same way.
      const standing = rateRound(entrants, results)
      for (const entrant of entrants) {
        const row = standing.get(entrant.id)!
        entrant.mu = row.mu
        entrant.sigma = row.sigma
        const stat = stats.get(entrant.id)!
        stat.played += row.played
        stat.wins += row.wins
      }
    }
  } finally {
    for (const host of hosts) host.close()
  }

  const table: TournamentRow[] = entrants
    .map((entrant) => {
      const stat = stats.get(entrant.id)!
      const bot = byId.get(entrant.id)!
      return {
        rank: 0,
        id: entrant.id,
        bot: bot.name,
        house: entrant.house,
        played: stat.played,
        wins: stat.wins,
        points: points(entrant),
        broken: stat.broken,
        mu: entrant.mu,
        sigma: entrant.sigma,
      }
    })
    .sort((a, b) => b.points - a.points || b.wins - a.wins || a.id - b.id)
    .map((row, index) => ({ ...row, rank: index + 1 }))

  return {
    folder,
    seed,
    rounds,
    plannedMatches,
    playedMatches,
    voidMatches,
    failedMatches,
    saveDir,
    bots: bots.map(({ id, name, file, house }) => ({ id, name, file, house })),
    table,
    replays,
    notes,
  }
}

/** Prints the event table. Kept separate from runTournament so tests can assert on the result. */
export function printTournament(result: TournamentResult): void {
  const submitted = result.bots.filter((bot) => !bot.house).length
  console.log(
    `\nTournament: ${submitted} bot${submitted === 1 ? '' : 's'} from ${result.folder} · ` +
      `${result.rounds} round${result.rounds === 1 ? '' : 's'} · seed ${result.seed}`,
  )
  console.table(
    result.table.map((row) => ({
      rank: row.rank,
      bot: row.bot,
      house: row.house ? 'yes' : '',
      played: row.played,
      wins: row.wins,
      points: row.points,
      broken: row.broken,
    })),
  )
  const problems = result.voidMatches + result.failedMatches
  if (problems === 0) {
    console.log(`All ${result.playedMatches} matches finished.`)
  } else {
    console.log(
      `${result.voidMatches} match(es) broken by a bot and ${result.failedMatches} worker failure(s). ` +
        `Broken matches are charged to the bot in the "broken" column and the tournament continued.`,
    )
    for (const note of result.notes.slice(0, 10)) console.log(`  ${note}`)
    if (result.notes.length > 10) console.log(`  ...and ${result.notes.length - 10} more`)
  }
  if (result.saveDir) console.log(`Saved ${result.replays.length} replays to ${result.saveDir}`)
}

const HELP = `Usage: pnpm tournament <folder> [--rounds 20] [--seed 1] [--save <dir>]

Reads every .js file in <folder> (sorted by file name), plays --rounds rounds of Snake Royale,
and prints a table scored with the same planRound/rateRound rules as the website ladder.
Folders with fewer than four bots fill the empty seats with house bots.

  pnpm tournament bots/                       20 rounds, table only
  pnpm tournament bots/ --rounds 5            a quicker event
  pnpm tournament bots/ --seed final-2027     fix the seed for a reproducible table
  pnpm tournament bots/ --save replays/       write every finished replay into replays/`

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      rounds: { type: 'string', default: String(DEFAULT_ROUNDS) },
      seed: { type: 'string', default: '1' },
      save: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  })
  if (values.help || positionals.length !== 1) {
    console.log(HELP)
    process.exit(values.help ? 0 : 1)
  }
  // pnpm runs this from packages/runner, but the folder is relative to where the user typed.
  if (process.env.INIT_CWD) process.chdir(process.env.INIT_CWD)
  const result = await runTournament({
    folder: positionals[0]!,
    rounds: Number(values.rounds),
    seed: values.seed,
    save: values.save,
  })
  printTournament(result)
}

// Only the CLI invocation parses argv and exits; importing this module from a test must not.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
