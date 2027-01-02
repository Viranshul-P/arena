import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { playReplay } from '@arena/engine'
import { snakeRoyale } from '@arena/snake-royale'
import type { SeasonMatchesPage } from '@arena/api/types'
import {
  DEFAULT_ALPHA,
  DEFAULT_MIN_SHARED_MATCHES,
  DEFAULT_TEMPERATURE,
  detectCollusion,
  formatCollusionReport,
} from './collusion.ts'
import { describeCopies } from './copies.ts'
import { extractSnakeRoyaleFeatures, type MatchFeatures } from './features.ts'
import { planLadder, playLadder, runLadder, uploadLadder, type LadderApi, type RoundFile } from './ladder.ts'
import {
  createLadderApi,
  createPublicReplayFetcher,
  loadSeasonData,
  loadSeasonReplays,
  normalizeArenaOrigin,
  validateMatchReplay,
  type ReplayLoadResult,
  type SeasonDataset,
} from './season.ts'

const HELP = `Usage: tsx src/ladder-cli.ts <run|plan|play|upload|copies|collusion> [--url https://...] [--round 2026-12-31]

  run       all three steps on a machine you control
  plan      writes round.json      needs ARENA_LADDER_TOKEN
  play      writes results.json    must NOT have ARENA_LADDER_TOKEN
  upload    sends results.json     needs ARENA_LADDER_TOKEN
  copies    reads round.json       lists bots that look copied, runs none of them
  collusion --url ... --season N   advisory report of unusual joint 1st/2nd pairs (read-only)
            [--input bundle.json]  offline mode using a saved season bundle (no token needed)
            [--min-matches 8] [--alpha 0.05] [--temperature 1] [--json] [--show-insufficient]

The round name defaults to today's date, so running twice on one day cannot count twice.`

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: 'string' },
    round: { type: 'string', default: new Date().toISOString().slice(0, 10) },
    season: { type: 'string' },
    input: { type: 'string' },
    'min-matches': { type: 'string' },
    alpha: { type: 'string' },
    temperature: { type: 'string' },
    json: { type: 'boolean', default: false },
    'show-insufficient': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
})
const [command] = positionals
const token = process.env.ARENA_LADDER_TOKEN
const load = <T>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T

function parsePositiveInt(raw: string, flag: string): number {
  if (!/^[1-9][0-9]*$/.test(raw)) throw new Error(`${flag} must be a positive integer`)
  const n = Number(raw)
  if (!Number.isSafeInteger(n)) throw new Error(`${flag} must be a safe integer`)
  return n
}

function parseAlpha(raw: string): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0 || n >= 1) throw new Error('--alpha must be strictly between 0 and 1')
  return n
}

function parseTemperature(raw: string): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) throw new Error('--temperature must be a finite non-negative number')
  return n
}

interface OfflineBundle extends SeasonMatchesPage {
  /** Optional map from numeric match ID string to raw replay JSON text or parsed object. */
  replays?: Record<string, unknown>
}

async function runCollusionOffline(path: string): Promise<{ dataset: SeasonDataset; replays: ReplayLoadResult }> {
  const bundle = load<OfflineBundle>(path)
  const seasonId = bundle?.season?.id
  if (typeof seasonId !== 'number' || !Number.isSafeInteger(seasonId) || seasonId < 1) {
    throw new Error('Offline bundle must contain a valid season.id')
  }
  const { replays: rawReplays, ...page } = bundle
  const api: LadderApi = async () => Response.json(page)
  const dataset = await loadSeasonData(api, seasonId)

  const loaded: ReplayLoadResult['loaded'] = []
  const skipped: ReplayLoadResult['skipped'] = []
  for (const match of dataset.matches) {
    if (match.void) {
      skipped.push({ matchId: match.id, roundId: match.roundId, status: 'void', reason: 'Match was void' })
      continue
    }
    const entry = rawReplays?.[String(match.id)]
    if (entry === undefined) {
      skipped.push({
        matchId: match.id,
        roundId: match.roundId,
        status: 'unavailable',
        reason: 'Replay not present in offline bundle',
      })
      continue
    }
    const text = typeof entry === 'string' ? entry : JSON.stringify(entry)
    const checked = validateMatchReplay(dataset.season.game, match, text)
    if (checked.ok) loaded.push(checked.value)
    else skipped.push(checked.skipped)
  }
  return { dataset, replays: { loaded, skipped } }
}

if (values.help) {
  console.log(HELP)
} else if (command === 'play') {
  if (token) throw new Error('Do not give the play step a token. It runs code written by strangers')
  const file = load<RoundFile>('round.json')
  writeFileSync('results.json', JSON.stringify({ key: file.round.key, outcomes: await playLadder(file) }))
} else if (command === 'copies') {
  console.log(describeCopies(load<RoundFile>('round.json')))
} else if (command === 'collusion') {
  if (values.url && values.input) throw new Error('Pass either --url or --input, not both')
  if (!values.url && !values.input) throw new Error('collusion needs either --url with --season, or --input <bundle.json>')
  const minSharedMatches =
    values['min-matches'] === undefined ? DEFAULT_MIN_SHARED_MATCHES : parsePositiveInt(values['min-matches'], '--min-matches')
  const alpha = values.alpha === undefined ? DEFAULT_ALPHA : parseAlpha(values.alpha)
  const temperature = values.temperature === undefined ? DEFAULT_TEMPERATURE : parseTemperature(values.temperature)

  let dataset: SeasonDataset
  let replays: ReplayLoadResult
  let siteUrl: string | undefined

  if (values.input) {
    if (values.season !== undefined) throw new Error('--season cannot be combined with --input')
    const offline = await runCollusionOffline(values.input)
    dataset = offline.dataset
    replays = offline.replays
  } else {
    if (!values.season || !token) throw new Error('collusion with --url needs --season and ARENA_LADDER_TOKEN')
    const seasonId = parsePositiveInt(values.season, '--season')
    siteUrl = normalizeArenaOrigin(values.url!)
    const api = createLadderApi(values.url!, token)
    const fetchReplay = createPublicReplayFetcher(values.url!)
    dataset = await loadSeasonData(api, seasonId)
    replays = await loadSeasonReplays(dataset, fetchReplay)
  }

  const featuresByMatch = new Map<number, MatchFeatures>()
  for (const item of replays.loaded) {
    const states = item.states.length > 0 ? item.states : playReplay(snakeRoyale, item.replay)
    const round = dataset.rounds.get(item.match.roundId)
    featuresByMatch.set(item.match.id, extractSnakeRoyaleFeatures(item.match, item.replay, states, round?.entrants))
  }

  const report = detectCollusion(dataset, featuresByMatch, replays.skipped, {
    minSharedMatches,
    alpha,
    temperature,
    siteUrl,
  })
  if (values.json) {
    console.log(JSON.stringify(report))
  } else {
    console.log(formatCollusionReport(report, { showInsufficient: values['show-insufficient'] }))
  }
} else if (command === 'plan' || command === 'upload' || command === 'run') {
  if (!values.url || !token) throw new Error('This step needs --url and ARENA_LADDER_TOKEN')
  const api: LadderApi = (path, init) =>
    fetch(new URL(path, values.url), { ...init, headers: { Authorization: `Bearer ${token}` } })
  if (command === 'run') {
    await runLadder(api, values.round, console.log)
  } else if (command === 'plan') {
    writeFileSync('round.json', JSON.stringify(await planLadder(api, values.round)))
  } else {
    const { key, outcomes } = load<{ key: string; outcomes: Parameters<typeof uploadLadder>[2] }>('results.json')
    console.log(JSON.stringify(await uploadLadder(api, key, outcomes)))
  }
} else {
  console.log(HELP)
  process.exit(1)
}
