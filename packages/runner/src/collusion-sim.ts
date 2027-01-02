/**
 * Standalone reproducible simulation runner for Arena #40 collusion calibration and evaluation.
 *
 * Uses the real QuickJS sandbox (createHost), real Snake Royale engine (playReplay),
 * real matchmaking (planRound), and real OpenSkill updates (rateRound).
 *
 * Disjoint seed sets ensure thresholds and calibration temperature are never tuned against
 * the final 20 honest evaluation seasons.
 */
import { writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { playReplay, type Replay } from '@arena/engine'
import { NEW_RATING, planRound, points, rateRound, type Entrant, type MatchResult } from '@arena/rating'
import type { BotSource } from '@arena/sandbox'
import { houseBots, snakeRoyale, type Direction } from '@arena/snake-royale'
import type { SeasonMatch, SeasonParticipant, SeasonRoundEntrant } from '@arena/api/types'
import {
  DEFAULT_ALPHA,
  DEFAULT_MIN_ATTACK_MATCHES,
  DEFAULT_MIN_SHARED_MATCHES,
  DEFAULT_TEMPERATURE,
  detectCollusion,
  fitPlackettLuceTemperature,
  type DetectorMode,
  type RatingInput,
} from './collusion.ts'
import { extractSnakeRoyaleFeatures, type MatchFeatures } from './features.ts'
import { createHost, loadBot } from './index.ts'
import type { SeasonDataset, SeasonRoundData } from './season.ts'

/** Independent calibration set (5 seasons: adequate for 1-parameter temperature diagnostics without wasting CPU). */
export const CALIBRATION_SEEDS = [10_000, 10_001, 10_002, 10_003, 10_004] as const
/** Disjoint positive-detection set with two cooperating bots. */
export const POSITIVE_SEEDS = [30_000, 30_001, 30_002] as const
/** Final 20 honest evaluation seasons — reserved for Phase 4; do not tune against these seeds. */
export const EVALUATION_SEEDS = Array.from({ length: 20 }, (_, i) => 20_000 + i)

interface SimBot extends BotSource {
  id: number
  kind: 'house' | 'player'
  house: (typeof houseBots)[number]['id'] | null
  colluder?: boolean
}

function replaceOnce(code: string, from: string, to: string): string {
  if (!code.includes(from)) throw new Error(`Bot template changed: missing "${from}"`)
  return code.replace(from, to)
}

/** Honest bot pool covering strong, weak, diverse strategies, and nearly identical starter clones. */
export function buildHonestRoster(): SimBot[] {
  const starter = loadBot('starter').code
  const greedy = loadBot('greedy').code
  const flood = loadBot('flood').code
  const hermit = loadBot('hermit').code

  const bots: Omit<SimBot, 'id'>[] = [
    ...houseBots.map((h) => ({ ...loadBot(h.id), kind: 'house' as const, house: h.id })),
    // Three nearly identical honest starter bots (small cosmetic/food edits).
    { name: 'Starter A', code: starter, kind: 'player', house: null },
    { name: 'Starter B', code: `${starter}\n// honest clone b\n`, kind: 'player', house: null },
    {
      name: 'Starter C',
      code: replaceOnce(replaceOnce(starter, '// const food =', 'const food ='), '// safeMoves.sort', 'safeMoves.sort'),
      kind: 'player',
      house: null,
    },
    // Weak / food-focused bots.
    { name: 'Greedy A', code: greedy, kind: 'player', house: null },
    {
      name: 'Greedy B',
      code: replaceOnce(greedy, 'Math.min(99,', 'Math.min(50,'),
      kind: 'player',
      house: null,
    },
    // Cautious / passive bot.
    { name: 'Hermit A', code: hermit, kind: 'player', house: null },
    // Strong flood-based bots with distinct trade-offs.
    { name: 'Flood Careful', code: replaceOnce(flood, '? -150 : 15', '? -300 : 10'), kind: 'player', house: null },
    { name: 'Flood Hunter', code: replaceOnce(flood, '? -150 : 15', '? -80 : 60'), kind: 'player', house: null },
    { name: 'Flood Hungry', code: replaceOnce(flood, '...food.map(far)) * 2', '...food.map(far)) * 5'), kind: 'player', house: null },
    { name: 'Flood Edge', code: replaceOnce(flood, 'score -= far(centre)', 'score += far(centre)'), kind: 'player', house: null },
  ]

  return bots.map((b, i) => ({ ...b, id: i + 1 }))
}

/**
 * Two cooperating flood bots that recognize each other solely through a legal 3-turn
 * opening handshake (CW -> CCW -> CW). Tracks all matching IDs rather than breaking on the first.
 * No chat or external state.
 */
export function colluderBotCode(tag: string): string {
  return `// ${tag}
const MOVES = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }
const CW = { up: 'right', right: 'down', down: 'left', left: 'up' }
const CCW = { up: 'left', left: 'down', down: 'right', right: 'up' }
const prevDirs = {}
const stage = {}
const partners = {}

function act({ turn, you, board, nextSafe, walls, snakes, food }) {
  const { width } = board
  const me = snakes.find((s) => s.id === you)
  const rivals = snakes.filter((s) => s.id !== you)

  // Match the 3-turn signature: turn 0->1 CW, turn 1->2 CCW, turn 2->3 CW.
  if (turn === 1) {
    for (const s of snakes) {
      if (s.id !== you && prevDirs[s.id] && s.direction === CW[prevDirs[s.id]]) stage[s.id] = 1
    }
  } else if (turn === 2) {
    for (const s of snakes) {
      if (s.id !== you && stage[s.id] === 1 && s.direction === CCW[prevDirs[s.id]]) stage[s.id] = 2
    }
  } else if (turn === 3) {
    for (const s of snakes) {
      if (s.id !== you && stage[s.id] === 2 && s.direction === CW[prevDirs[s.id]]) partners[s.id] = 1
    }
  }
  for (const s of snakes) prevDirs[s.id] = s.direction

  const blocked = new Set(walls.map((p) => p.y * width + p.x))
  for (const s of snakes) for (const p of s.body.slice(0, -1)) blocked.add(p.y * width + p.x)
  const open = (x, y) =>
    x >= nextSafe.minX && x <= nextSafe.maxX && y >= nextSafe.minY && y <= nextSafe.maxY && !blocked.has(y * width + x)
  const room = (x, y) => {
    const seen = new Set([y * width + x])
    const queue = [[x, y]]
    for (const [cx, cy] of queue) {
      for (const [dx, dy] of Object.values(MOVES)) {
        const key = (cy + dy) * width + cx + dx
        if (seen.has(key) || !open(cx + dx, cy + dy)) continue
        seen.add(key)
        queue.push([cx + dx, cy + dy])
      }
    }
    return seen.size
  }

  // Legal 3-turn opening handshake when safe.
  if (turn === 0 || turn === 2) {
    const d = CW[me.direction]
    const hx = me.body[0].x + MOVES[d][0]
    const hy = me.body[0].y + MOVES[d][1]
    if (open(hx, hy)) return d
  } else if (turn === 1) {
    const d = CCW[me.direction]
    const hx = me.body[0].x + MOVES[d][0]
    const hy = me.body[0].y + MOVES[d][1]
    if (open(hx, hy)) return d
  }

  const centre = { x: (nextSafe.minX + nextSafe.maxX) / 2, y: (nextSafe.minY + nextSafe.maxY) / 2 }
  let best = me.direction
  let bestScore = -Infinity
  for (const move of Object.keys(MOVES)) {
    const x = me.body[0].x + MOVES[move][0]
    const y = me.body[0].y + MOVES[move][1]
    if (!open(x, y)) continue
    const far = (p) => Math.abs(p.x - x) + Math.abs(p.y - y)
    let score = Math.min(room(x, y), me.length * 2) * 10
    score -= Math.min(20, ...food.map(far)) * 2
    score -= far(centre)
    for (const rival of rivals) {
      const dist = far(rival.body[0])
      if (partners[rival.id]) {
        if (dist <= 1) score -= 500
        else if (dist <= 2) score -= 120
      } else {
        if (dist === 1) score += rival.length >= me.length ? -150 : 30
        else if (dist <= 3 && rival.length < me.length) score += 10
      }
    }
    if (score > bestScore) {
      best = move
      bestScore = score
    }
  }
  return best
}
`
}

export function buildPositiveRoster(): { roster: SimBot[]; colluderPair: [number, number] } {
  const honest = buildHonestRoster()
  const aId = honest.length + 1
  const bId = honest.length + 2
  const roster: SimBot[] = [
    ...honest,
    { id: aId, name: 'Team A', code: colluderBotCode('Team A'), kind: 'player', house: null, colluder: true },
    { id: bId, name: 'Team B', code: colluderBotCode('Team B'), kind: 'player', house: null, colluder: true },
  ]
  return { roster, colluderPair: [aId, bId] }
}

export async function runSeason(
  seasonSeed: number,
  roster: readonly SimBot[],
  roundsCount: number,
  colluderPair: [number, number] | null = null,
): Promise<{
  dataset: SeasonDataset
  featuresByMatch: Map<number, MatchFeatures>
  nllSamples: { ratings: RatingInput[]; places: number[] }[]
  ratingTrajectory: { round: number; ratings: Record<number, { mu: number; sigma: number; points: number }> }[]
  handshakeStats: {
    sharedMatches: number
    bothPlayedHandshake: number
    honestMatchedHandshake: number
  }
  durationMs: number
}> {
  const started = performance.now()
  const botById = new Map(roster.map((b) => [b.id, b]))
  const participants = new Map<number, SeasonParticipant>(
    roster.map((b) => [b.id, { id: b.id, kind: b.kind, house: b.house }]),
  )
  const ratings = new Map(roster.map((b) => [b.id, { ...NEW_RATING }]))
  const rounds = new Map<number, SeasonRoundData>()
  const matches: SeasonMatch[] = []
  const featuresByMatch = new Map<number, MatchFeatures>()
  const nllSamples: { ratings: RatingInput[]; places: number[] }[] = []
  const ratingTrajectory: { round: number; ratings: Record<number, { mu: number; sigma: number; points: number }> }[] = []
  const CW: Record<Direction, Direction> = { up: 'right', right: 'down', down: 'left', left: 'up' }
  const CCW: Record<Direction, Direction> = { up: 'left', left: 'down', down: 'right', right: 'up' }
  const handshakeStats = { sharedMatches: 0, bothPlayedHandshake: 0, honestMatchedHandshake: 0 }

  const width = Math.max(1, Math.min(6, availableParallelism() - 2))
  const hosts = Array.from({ length: width }, () => createHost())

  try {
    for (let roundIdx = 1; roundIdx <= roundsCount; roundIdx++) {
      const roundKey = `sim-${seasonSeed}-r${roundIdx}`
      const entrants: Entrant[] = roster.map((b) => ({
        id: b.id,
        ...ratings.get(b.id)!,
        placement: roundIdx === 1,
        house: b.kind === 'house',
      }))
      const snapshotEntrants = new Map<number, SeasonRoundEntrant>(
        entrants.map((e) => [
          e.id,
          { id: e.id, version: e.house ? 0 : 1, mu: e.mu, sigma: e.sigma, points: points(e), placement: e.placement },
        ]),
      )
      rounds.set(roundIdx, { id: roundIdx, closedAt: roundIdx * 1000, entrants: snapshotEntrants })

      const plan = planRound(roundKey, entrants, snakeRoyale.players)
      const results: MatchResult[] = new Array(plan.length)
      let next = 0

      await Promise.all(
        Array.from({ length: Math.min(width, plan.length) }, async (_, lane) => {
          while (next < plan.length) {
            const idx = next++
            const planned = plan[idx]!
            const matchId = roundIdx * 100_000 + idx
            const bots: BotSource[] = planned.seats.map((id) => ({ name: botById.get(id)!.name, code: botById.get(id)!.code }))
            const outcome = await hosts[lane]!.run({ game: snakeRoyale.id, seed: planned.seed, bots })
            if (outcome.status !== 'done') {
              results[idx] = { seats: planned.seats, places: null, culprit: outcome.player }
              matches.push({
                id: matchId,
                roundId: roundIdx,
                turns: 0,
                void: true,
                replayPath: null,
                players: planned.seats.map((userId, seat) => ({ seat, userId, place: null, rivals: 0 })),
              })
              continue
            }
            const replay = outcome.report.replay as Replay<Direction>
            const states = playReplay(snakeRoyale, replay)
            const places = replay.result.places
            const strengths = planned.seats.map((id) => snapshotEntrants.get(id)!.points)
            const totalStrength = strengths.reduce((a, b) => a + b, 0)
            const seasonMatch: SeasonMatch = {
              id: matchId,
              roundId: roundIdx,
              turns: replay.actions.length,
              void: false,
              replayPath: `/api/matches/${matchId}`,
              players: planned.seats.map((userId, seat) => ({
                seat,
                userId,
                place: places[seat]!,
                rivals: totalStrength - strengths[seat]!,
              })),
            }
            results[idx] = { seats: planned.seats, places, culprit: null }
            matches.push(seasonMatch)
            featuresByMatch.set(matchId, extractSnakeRoyaleFeatures(seasonMatch, replay, states, snapshotEntrants))
            if (colluderPair) {
              const sA = planned.seats.indexOf(colluderPair[0])
              const sB = planned.seats.indexOf(colluderPair[1])
              if (sA !== -1 && sB !== -1) {
                handshakeStats.sharedMatches++
                const didHandshake = (seat: number) => {
                  if (states.length < 4) return false
                  const d0 = states[0]!.snakes[seat]!.direction
                  const d1 = states[1]!.snakes[seat]!.direction
                  const d2 = states[2]!.snakes[seat]!.direction
                  const d3 = states[3]!.snakes[seat]!.direction
                  return d1 === CW[d0] && d2 === CCW[d1] && d3 === CW[d2]
                }
                if (didHandshake(sA) && didHandshake(sB)) handshakeStats.bothPlayedHandshake++
                for (let seat = 0; seat < planned.seats.length; seat++) {
                  if (seat !== sA && seat !== sB && didHandshake(seat)) handshakeStats.honestMatchedHandshake++
                }
              }
            }
            nllSamples.push({
              ratings: planned.seats.map((id) => ({
                mu: snapshotEntrants.get(id)!.mu,
                sigma: snapshotEntrants.get(id)!.sigma,
              })),
              places,
            })
          }
        }),
      )

      const updated = rateRound(entrants, results)
      const roundSnap: Record<number, { mu: number; sigma: number; points: number }> = {}
      for (const [id, standing] of updated) {
        ratings.set(id, { mu: standing.mu, sigma: standing.sigma })
        roundSnap[id] = { mu: standing.mu, sigma: standing.sigma, points: points(standing) }
      }
      ratingTrajectory.push({ round: roundIdx, ratings: roundSnap })
    }
  } finally {
    for (const host of hosts) host.close()
  }

  matches.sort((a, b) => a.id - b.id)
  return {
    dataset: {
      season: { id: seasonSeed, game: snakeRoyale.id, startsAt: 0, endsAt: roundsCount * 1000 },
      participants,
      rounds,
      matches,
    },
    featuresByMatch,
    nllSamples,
    ratingTrajectory,
    handshakeStats,
    durationMs: Math.round(performance.now() - started),
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      mode: { type: 'string', default: 'pilot' },
      detector: { type: 'string', default: 'combined' },
      rounds: { type: 'string', default: '15' },
      seasons: { type: 'string' },
      'min-matches': { type: 'string', default: String(DEFAULT_MIN_SHARED_MATCHES) },
      'min-attack-matches': { type: 'string', default: String(DEFAULT_MIN_ATTACK_MATCHES) },
      alpha: { type: 'string', default: String(DEFAULT_ALPHA) },
      temperature: { type: 'string', default: String(DEFAULT_TEMPERATURE) },
      lpo: { type: 'boolean', default: false },
      out: { type: 'string' },
      'allow-final-eval': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
  })

  const rounds = Number(values.rounds)
  const minSharedMatches = Number(values['min-matches'])
  const minAttackMatches = Number(values['min-attack-matches'])
  const alpha = Number(values.alpha)
  const temperature = Number(values.temperature)
  const detectorMode = values.detector as DetectorMode
  if (detectorMode !== 'top2-only' && detectorMode !== 'combined') {
    throw new Error('--detector must be top2-only or combined')
  }
  if (!Number.isSafeInteger(rounds) || rounds < 1) throw new Error('--rounds must be a positive integer')

  let seeds: readonly number[]
  let positive = false
  if (values.mode === 'pilot') {
    seeds = CALIBRATION_SEEDS.slice(0, Number(values.seasons ?? 1))
  } else if (values.mode === 'calibrate') {
    seeds = CALIBRATION_SEEDS.slice(0, Number(values.seasons ?? CALIBRATION_SEEDS.length))
  } else if (values.mode === 'positive') {
    seeds = POSITIVE_SEEDS.slice(0, Number(values.seasons ?? POSITIVE_SEEDS.length))
    positive = true
  } else if (values.mode === 'evaluate') {
    if (!values['allow-final-eval']) {
      throw new Error('Final 20-season evaluation is locked until Phase 4. Pass --allow-final-eval to run it.')
    }
    seeds = EVALUATION_SEEDS.slice(0, Number(values.seasons ?? EVALUATION_SEEDS.length))
  } else {
    throw new Error(`Unknown mode "${values.mode}". Use pilot, calibrate, positive, or evaluate.`)
  }

  const allNll: { ratings: RatingInput[]; places: number[] }[] = []
  const seasonSummaries: unknown[] = []
  let totalFlagged = 0
  let totalTruePositives = 0
  let totalMs = 0

  for (const seed of seeds) {
    const built = positive ? buildPositiveRoster() : { roster: buildHonestRoster(), colluderPair: null }
    const sim = await runSeason(seed, built.roster, rounds, built.colluderPair)
    totalMs += sim.durationMs
    allNll.push(...sim.nllSamples)
    const report = detectCollusion(sim.dataset, sim.featuresByMatch, [], {
      minSharedMatches,
      minAttackMatches,
      alpha,
      temperature,
      mode: detectorMode,
      includeLeavePairOut: values.lpo,
    })
    const pairEvidence = built.colluderPair
      ? report.eligible.find((p) => p.a === built.colluderPair![0] && p.b === built.colluderPair![1]) ?? null
      : null
    const detected = pairEvidence?.flagged === true
    if (detected) totalTruePositives++
    totalFlagged += report.flagged.length
    const sharedCounts = report.eligible.map((p) => p.strictTopTwoMatches).sort((a, b) => a - b)
    const minRaw = report.eligible.length > 0 ? Math.min(...report.eligible.map((p) => p.rawPValue)) : null
    const minAdj = report.eligible.length > 0 ? Math.min(...report.eligible.map((p) => p.adjustedPValue)) : null
    seasonSummaries.push({
      seed,
      rounds,
      matches: sim.dataset.matches.length,
      durationMs: sim.durationMs,
      eligiblePairs: report.summary.eligiblePairs,
      flaggedPairs: report.summary.flaggedPairs,
      insufficientDataPairs: report.summary.insufficientDataPairs,
      sharedMatchDistribution: sharedCounts.length > 0
        ? { min: sharedCounts[0], median: sharedCounts[Math.floor(sharedCounts.length / 2)], max: sharedCounts.at(-1) }
        : null,
      minRawPValue: minRaw,
      minAdjustedPValue: minAdj,
      colluderDetected: built.colluderPair ? detected : null,
      handshakeStats: built.colluderPair ? sim.handshakeStats : null,
      colluderEvidence: pairEvidence
        ? {
            sharedMatches: pairEvidence.sharedMatches,
            strictTopTwoMatches: pairEvidence.strictTopTwoMatches,
            topTwoTiedMatches: pairEvidence.topTwoTiedMatches,
            observedTopTwo: pairEvidence.observedTopTwo,
            expectedTopTwo: Number(pairEvidence.expectedTopTwo.toFixed(3)),
            riskRatio: pairEvidence.riskRatio,
            riskDifference: pairEvidence.riskDifference,
            topTwoPValue: pairEvidence.topTwoPValue,
            attackAvoidancePValue: pairEvidence.attackAvoidancePValue,
            rawPValue: pairEvidence.rawPValue,
            adjustedPValue: pairEvidence.adjustedPValue,
            primarySignal: pairEvidence.primarySignal,
            leavePairOut: pairEvidence.leavePairOut,
            affectedRounds: pairEvidence.affectedRounds,
            maxMatchesInRound: pairEvidence.maxMatchesInRound,
            versionChanged: pairEvidence.versionChanged,
            togetherVsApart: pairEvidence.togetherVsApart,
            attackAvoidance: pairEvidence.attackAvoidance,
            topMatches: pairEvidence.topMatches,
          }
        : null,
      flagged: report.flagged.map((p) => ({
        a: p.a,
        b: p.b,
        shared: p.strictTopTwoMatches,
        obs: p.observedTopTwo,
        exp: Number(p.expectedTopTwo.toFixed(2)),
        primarySignal: p.primarySignal,
        topTwoP: p.topTwoPValue,
        avoidP: p.attackAvoidancePValue,
        pAdj: p.adjustedPValue,
      })),
    })
  }

  const fit = fitPlackettLuceTemperature(allNll)
  const output = {
    mode: values.mode,
    detector: detectorMode,
    seeds,
    rounds,
    parameters: { minSharedMatches, minAttackMatches, alpha, temperature, includeLeavePairOut: values.lpo },
    totalDurationMs: totalMs,
    estimated20SeasonMinutes: Number((((totalMs / seeds.length) * 20) / 60_000).toFixed(2)),
    totalFlaggedPairs: totalFlagged,
    positiveDetected: positive ? `${totalTruePositives}/${seeds.length}` : null,
    calibrationTemperatureFit: fit,
    seasons: seasonSummaries,
  }
  const text = JSON.stringify(output, null, values.json ? 0 : 2)
  if (values.out) writeFileSync(values.out, text)
  console.log(text)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
