/**
 * Advisory collusion detector for ranked Snake Royale seasons.
 *
 * Primary inferential test: unusually frequent strict 1st-and-2nd finishes conditioned on
 * four-player match composition using pre-round OpenSkill ratings as an approximate
 * Plackett-Luce model, with Holm-Bonferroni correction across eligible participant pairs.
 *
 * Attack avoidance, together-vs-apart placement lift, kill attribution, round concentration,
 * and version changes are reported as supporting descriptive context only. They do not alter
 * the primary p-value.
 *
 * Adjusted p-values are model-based bounds on the false-alarm rate under the approximate null
 * hypothesis; they are NOT probabilities of cheating, and multiple-testing correction cannot
 * compensate for a misspecified null model. A person always decides.
 */
import type { SeasonMatch, SeasonParticipant } from '@arena/api/types'
import type { MatchFeatures } from './features.ts'
import type { ReplaySkipStatus, SeasonDataset, SkippedReplay } from './season.ts'

/** Default OpenSkill 5.0.1 Plackett-Luce beta = sigma_0 / 2 = 25 / 6. */
export const OPENSKILL_BETA = 25 / 6
export const DEFAULT_MIN_SHARED_MATCHES = 8
export const DEFAULT_MIN_ATTACK_MATCHES = 6
export const DEFAULT_ALPHA = 0.05
export const DEFAULT_TEMPERATURE = 1
export const DEFAULT_MAX_SUSPICIOUS_MATCHES = 5
export const DEFAULT_MAX_REPORTED_PAIRS = 50
export const DEFAULT_LPO_RIDGE = 0.5

export type DetectorMode = 'top2-only' | 'combined'

const PERMUTATIONS_4 = [
  [0, 1, 2, 3], [0, 1, 3, 2], [0, 2, 1, 3], [0, 2, 3, 1], [0, 3, 1, 2], [0, 3, 2, 1],
  [1, 0, 2, 3], [1, 0, 3, 2], [1, 2, 0, 3], [1, 2, 3, 0], [1, 3, 0, 2], [1, 3, 2, 0],
  [2, 0, 1, 3], [2, 0, 3, 1], [2, 1, 0, 3], [2, 1, 3, 0], [2, 3, 0, 1], [2, 3, 1, 0],
  [3, 0, 1, 2], [3, 0, 2, 1], [3, 1, 0, 2], [3, 1, 2, 0], [3, 2, 0, 1], [3, 2, 1, 0],
] as const

export interface RatingInput {
  mu: number
  sigma: number
}

export interface CollusionOptions {
  minSharedMatches?: number
  minAttackMatches?: number
  alpha?: number
  /** Global inverse-temperature multiplier on OpenSkill's mu / c_m scale (default 1). */
  temperature?: number
  /** 'combined' uses Bonferroni(top2, mutual attack avoidance); 'top2-only' uses joint top-2 only. */
  mode?: DetectorMode
  /** Also compute leave-pair-out regularized Plackett-Luce sensitivity stats for eligible pairs. */
  includeLeavePairOut?: boolean
  /** Optional site origin used to format /match/<id> links. */
  siteUrl?: string
  maxMatchesPerPair?: number
  includeHouseBots?: boolean
}

export interface AttackComparison {
  attackerUserId: number
  targetUserId: number
  partnerOpportunities: number
  partnerHostileMoves: number
  partnerRate: number | null
  otherOpportunities: number
  otherHostileMoves: number
  otherRate: number | null
  /** partnerRate - otherRate (negative means fewer hostile moves toward partner than others). */
  rateDifference: number | null
  /** Match-level disjoint cluster counts used for the one-sided Mann-Whitney U test. */
  partnerMatches: number
  apartMatches: number
  meanMatchRatePartner: number | null
  meanMatchRateApart: number | null
  /** One-sided Mann-Whitney U p-value testing lower per-match attack rate toward partner vs apart matches. */
  pValue: number | null
  killsOnPartner: number
  killsByPartner: number
}

export interface TogetherApartSummary {
  userId: number
  matchesTogether: number
  matchesApart: number
  meanResidualTogether: number | null
  meanResidualApart: number | null
  /** meanResidualTogether - meanResidualApart (positive means higher than expected when paired). */
  lift: number | null
}

export interface SuspiciousMatchRef {
  matchId: number
  roundId: number
  url: string
  places: [number, number]
  /** Model-based joint top-2 probability for this match. */
  expectedTopTwoProbability: number
  /** -ln(p_m), higher means more surprising under the approximate Plackett-Luce model. */
  surprise: number
}

export interface VersionPairCount {
  versionA: number
  versionB: number
  matches: number
}

export interface PairEvidence {
  a: number
  b: number
  sharedMatches: number
  /** Shared non-void matches without a tie inside places <= 2. */
  strictTopTwoMatches: number
  topTwoTiedMatches: number
  observedTopTwo: number
  expectedTopTwo: number
  varianceTopTwo: number
  riskRatio: number | null
  riskDifference: number
  standardizedResidual: number | null
  rawPValue: number
  topTwoPValue: number
  /** Mutual attack avoidance IUT p-value: max(p(A->B), p(B->A)), or null if insufficient replay matches. */
  attackAvoidancePValue: number | null
  /** Number of inferential signals combined inside this pair (1 or 2). */
  signalsCombined: number
  /** Which signal drove the minimum raw p-value inside the pair. */
  primarySignal: 'top2' | 'attack_avoidance'
  /** Optional leave-pair-out sensitivity check (excludes all matches where A and B met). */
  leavePairOut: {
    expectedTopTwo: number
    rawPValue: number
    matchesFit: number
  } | null
  adjustedPValue: number
  flagged: boolean
  affectedRounds: number
  maxMatchesInRound: number
  versionChanged: boolean
  versionPairs: VersionPairCount[]
  replayCoverage: {
    loaded: number
    missingOrInvalid: number
  }
  attackAvoidance: {
    available: boolean
    aToB: AttackComparison | null
    bToA: AttackComparison | null
  }
  togetherVsApart: {
    a: TogetherApartSummary
    b: TogetherApartSummary
  }
  topMatches: SuspiciousMatchRef[]
  reasons: string[]
}

export interface InsufficientPair {
  a: number
  b: number
  sharedMatches: number
  strictTopTwoMatches: number
  topTwoTiedMatches: number
  reason: string
}

export interface CollusionReport {
  season: SeasonDataset['season']
  parameters: {
    minSharedMatches: number
    minAttackMatches: number
    alpha: number
    temperature: number
    mode: DetectorMode
    multipleTesting: 'holm-bonferroni'
    withinPairCorrection: 'bonferroni'
    model: 'approximate-plackett-luce-poisson-binomial'
  }
  summary: {
    totalMatches: number
    analyzedMatches: number
    voidMatches: number
    unavailableReplays: number
    incompatibleReplays: number
    invalidReplays: number
    eligiblePairs: number
    flaggedPairs: number
    insufficientDataPairs: number
  }
  disclaimer: string
  flagged: PairEvidence[]
  /** All eligible pairs sorted by adjusted p-value ascending, then raw p-value, then IDs. */
  eligible: PairEvidence[]
  insufficientData: InsufficientPair[]
  skipped: SkippedReplay[]
  participants: SeasonParticipant[]
}

export const ADVISORY_DISCLAIMER =
  'Advisory only: statistical outliers are not proof of teaming. A person decides before taking any action. ' +
  'Adjusted p-values are model-based bounds under an approximate null hypothesis (not probabilities of cheating), ' +
  'and multiple-testing correction cannot compensate for a misspecified null model.'

/**
 * Exact OpenSkill 5.0.1 Plackett-Luce match scale c_m = sqrt(sum(sigma_k^2 + beta^2)),
 * with numerically stabilized weights w_i = exp(temperature * mu_i / c_m - maxEta).
 */
export function computeMatchWeights(
  ratings: readonly RatingInput[],
  temperature = DEFAULT_TEMPERATURE,
  beta = OPENSKILL_BETA,
): number[] {
  if (ratings.length === 0) return []
  if (!Number.isFinite(temperature) || temperature < 0) {
    throw new Error(`temperature must be finite and non-negative, got ${temperature}`)
  }
  const betaSq = beta * beta
  const cSq = ratings.reduce((sum, r) => sum + r.sigma * r.sigma + betaSq, 0)
  const c = Math.sqrt(Math.max(Number.EPSILON, cSq))
  const etas = ratings.map((r) => (temperature * r.mu) / c)
  const maxEta = Math.max(...etas)
  return etas.map((eta) => Math.exp(eta - maxEta))
}

/**
 * Approximate Plackett-Luce probability that unordered seats {seatA, seatB} take strictly
 * 1st and 2nd place (in either order). Avoids catastrophic denominator cancellation by
 * summing remaining weights directly instead of subtracting from the total.
 */
export function pairTopTwoProbability(weights: readonly number[], seatA: number, seatB: number): number {
  if (seatA === seatB) throw new Error('seatA and seatB must differ')
  const total = weights.reduce((sum, w) => sum + w, 0)
  if (!(total > 0) || !Number.isFinite(total)) return 0
  const wa = weights[seatA]!
  const wb = weights[seatB]!
  const remA = weights.reduce((sum, w, i) => (i === seatA ? sum : sum + w), 0)
  const remB = weights.reduce((sum, w, i) => (i === seatB ? sum : sum + w), 0)
  const pAB = remA > 0 ? (wa / total) * (wb / remA) : 0
  const pBA = remB > 0 ? (wb / total) * (wa / remB) : 0
  const p = pAB + pBA
  return Math.min(1, Math.max(0, p))
}

/**
 * Complementary error function erfc(x) using Cody/Press et al. Chebyshev approximation
 * (relative error < 1.2e-7 across all real x, accurate in extreme tails).
 */
function erfc(x: number): number {
  const z = Math.abs(x)
  const t = 1 / (1 + 0.5 * z)
  const ans =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    )
  return x >= 0 ? ans : 2 - ans
}

/** Standard normal CDF Phi(z). */
export function normalCdf(z: number): number {
  if (!Number.isFinite(z)) return z > 0 ? 1 : 0
  return 0.5 * erfc(-z / Math.SQRT2)
}

/**
 * One-sided tie-corrected Mann-Whitney U test (H1: group1 tends to be LESS than group2).
 * Returns null if variance is zero (all observations tied) or either group is empty.
 */
export function mannWhitneyLowerTail(group1: readonly number[], group2: readonly number[]): number | null {
  const n1 = group1.length
  const n2 = group2.length
  if (n1 === 0 || n2 === 0) return null
  const combined = [
    ...group1.map((v) => ({ v, g: 1 })),
    ...group2.map((v) => ({ v, g: 2 })),
  ].sort((a, b) => a.v - b.v)

  const n = n1 + n2
  let rankSum1 = 0
  let tieCorrection = 0
  for (let i = 0; i < n; ) {
    let j = i + 1
    while (j < n && combined[j]!.v === combined[i]!.v) j++
    const t = j - i
    const avgRank = (i + 1 + j) / 2
    for (let k = i; k < j; k++) {
      if (combined[k]!.g === 1) rankSum1 += avgRank
    }
    if (t > 1) tieCorrection += t * t * t - t
    i = j
  }

  const u1 = rankSum1 - (n1 * (n1 + 1)) / 2
  const mu = (n1 * n2) / 2
  const denom = n * (n - 1)
  const varU = denom > 0 ? ((n1 * n2) / 12) * (n + 1 - tieCorrection / denom) : 0
  if (!(varU > 0)) return 1
  // Continuity correction toward the null (conservative for lower tail).
  const z = (u1 - mu + 0.5) / Math.sqrt(varU)
  return Math.min(1, Math.max(0, normalCdf(z)))
}

/**
 * Fits ridge-regularized Plackett-Luce log-skills strictly on matches excluding pair {excludeA, excludeB},
 * preventing circular rating inflation from a pair's shared outcomes.
 */
export function fitLeavePairOutSkills(
  matches: readonly { players: readonly number[]; places: readonly number[] }[],
  excludeA: number,
  excludeB: number,
  ridge = DEFAULT_LPO_RIDGE,
  iterations = 30,
): { skills: Map<number, number>; matchesFit: number } {
  const fitMatches = matches.filter(
    (m) =>
      m.players.length === 4 &&
      new Set(m.places).size === 4 &&
      !(m.players.includes(excludeA) && m.players.includes(excludeB)),
  )
  const skills = new Map<number, number>()
  for (const m of fitMatches) for (const id of m.players) skills.set(id, 0)
  if (fitMatches.length === 0) return { skills, matchesFit: 0 }

  // Scaled L2-regularized gradient ascent with clipped updates (convex objective -> stable convergence).
  const stepBase = 0.5
  for (let iter = 0; iter < iterations; iter++) {
    const grad = new Map<number, number>()
    for (const [id, theta] of skills) grad.set(id, -ridge * theta)
    for (const m of fitMatches) {
      const order = [0, 1, 2, 3].sort((a, b) => m.places[a]! - m.places[b]!)
      const thetas = order.map((seat) => skills.get(m.players[seat]!)!)
      const maxTheta = Math.max(...thetas)
      const weights = thetas.map((t) => Math.exp(t - maxTheta))
      for (let r = 0; r < 3; r++) {
        let denom = 0
        for (let k = r; k < 4; k++) denom += weights[k]!
        if (!(denom > 0)) continue
        const winId = m.players[order[r]!]!
        grad.set(winId, grad.get(winId)! + 1)
        for (let k = r; k < 4; k++) {
          const pId = m.players[order[k]!]!
          grad.set(pId, grad.get(pId)! - weights[k]! / denom)
        }
      }
    }
    const lr = stepBase / (Math.max(1, fitMatches.length / 4) * Math.sqrt(1 + iter * 0.1))
    for (const [id, theta] of skills) {
      const delta = Math.max(-0.5, Math.min(0.5, lr * grad.get(id)!))
      const next = theta + delta
      skills.set(id, Math.max(-8, Math.min(8, next)))
    }
  }
  return { skills, matchesFit: fitMatches.length }
}

/**
 * Exact normalized placement scores E[score_i] under Plackett-Luce weights for a 4-player match,
 * where score = (4 - place) / 3 in [0, 1].
 */
export function expectedPlacementScores(weights: readonly number[]): number[] {
  const n = weights.length
  if (n !== 4) throw new Error(`Expected 4 players, got ${n}`)
  const total = weights.reduce((sum, w) => sum + w, 0)
  const expected = [0, 0, 0, 0]
  if (!(total > 0) || !Number.isFinite(total)) return [0.5, 0.5, 0.5, 0.5]

  for (const order of PERMUTATIONS_4) {
    let rem = total
    let prob = 1
    for (let rank = 0; rank < 4; rank++) {
      const seat = order[rank]!
      const w = weights[seat]!
      if (rem <= 0 || w <= 0) {
        prob = 0
        break
      }
      prob *= w / rem
      rem -= w
    }
    if (prob === 0) continue
    for (let rank = 0; rank < 4; rank++) {
      expected[order[rank]!]! += prob * ((3 - rank) / 3)
    }
  }
  return expected
}

/** Tie-adjusted normalized placement score in [0, 1] using average rank for tied players. */
export function tieAdjustedPlacementScores(places: readonly number[]): number[] {
  const n = places.length
  return places.map((place) => {
    const strictlyBetter = places.filter((other) => other < place).length
    const tied = places.filter((other) => other === place).length
    const averageRank = strictlyBetter + (tied + 1) / 2
    return (n - averageRank) / (n - 1)
  })
}

/**
 * Poisson-Binomial upper-tail probability P(sum X_i >= observed) via DP convolution.
 * Assumes independent Bernoulli(p_i) trials conditional on match parameters.
 * Sums tail entries from smallest to largest for numerical stability.
 */
export function poissonBinomialUpperTail(probabilities: readonly number[], observed: number): number {
  const n = probabilities.length
  if (observed <= 0) return 1
  if (observed > n) return 0

  let dp = new Float64Array(n + 1)
  dp[0] = 1
  for (let i = 0; i < n; i++) {
    const p = Math.min(1, Math.max(0, probabilities[i]!))
    const q = 1 - p
    const next = new Float64Array(i + 2)
    for (let k = 0; k <= i; k++) {
      const val = dp[k]!
      if (val === 0) continue
      next[k]! += val * q
      next[k + 1]! += val * p
    }
    dp = next
  }

  let tail = 0
  for (let k = n; k >= observed; k--) {
    tail += dp[k]!
  }
  return Math.min(1, Math.max(0, tail))
}

/**
 * Negative log-likelihood per match of the global temperature parameter kappa under the
 * Plackett-Luce model (strict non-tied rankings), for calibration diagnostics.
 */
export function fitPlackettLuceTemperature(
  matches: readonly { ratings: readonly RatingInput[]; places: readonly number[] }[],
  grid: readonly number[] = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4],
): { temperature: number; meanNll: number; matchesUsed: number } {
  const strict = matches.filter((m) => m.places.length === 4 && new Set(m.places).size === 4)
  if (strict.length === 0) return { temperature: 1, meanNll: 0, matchesUsed: 0 }

  let bestTemp = 1
  let bestNll = Infinity
  for (const temp of grid) {
    let nll = 0
    for (const m of strict) {
      const weights = computeMatchWeights(m.ratings, temp)
      const order = [0, 1, 2, 3].sort((a, b) => m.places[a]! - m.places[b]!)
      let rem = weights.reduce((s, w) => s + w, 0)
      for (const seat of order) {
        const w = weights[seat]!
        nll -= Math.log(Math.max(Number.MIN_VALUE, w / Math.max(Number.MIN_VALUE, rem)))
        rem -= w
      }
    }
    const mean = nll / strict.length
    if (mean < bestNll) {
      bestNll = mean
      bestTemp = temp
    }
  }
  return { temperature: bestTemp, meanNll: bestNll, matchesUsed: strict.length }
}

/**
 * Holm-Bonferroni step-down adjusted p-values (valid FWER control under arbitrary dependence).
 * Preserves input order.
 */
export function holmBonferroni(rawPValues: readonly number[]): number[] {
  const m = rawPValues.length
  if (m === 0) return []
  const indexed = rawPValues.map((p, idx) => ({ p: Math.min(1, Math.max(0, p)), idx }))
  indexed.sort((x, y) => x.p - y.p || x.idx - y.idx)
  const adjusted = new Array<number>(m)
  let runningMax = 0
  for (let i = 0; i < m; i++) {
    const candidate = Math.min(1, indexed[i]!.p * (m - i))
    runningMax = Math.max(runningMax, candidate)
    adjusted[indexed[i]!.idx] = runningMax
  }
  return adjusted
}

/** Strict unordered top-2 user IDs (sorted ascending), or null if places <= 2 contains a tie. */
function strictTopTwoUsers(match: SeasonMatch): [number, number] | null {
  const top = match.players.filter((p) => p.place !== null && p.place <= 2)
  if (top.length !== 2) return null
  const [x, y] = [top[0]!.userId, top[1]!.userId]
  return x < y ? [x, y] : [y, x]
}

const orderedKey = (a: number, b: number) => `${a}>${b}`

function countSkippedByStatus(skipped: readonly SkippedReplay[], status: ReplaySkipStatus): number {
  let n = 0
  for (const s of skipped) if (s.status === status) n++
  return n
}

function formatMatchUrl(matchId: number, siteUrl?: string): string {
  return siteUrl ? `${siteUrl.replace(/\/+$/, '')}/match/${matchId}` : `/match/${matchId}`
}

interface PairAccumulator {
  a: number
  b: number
  sharedMatches: number
  strictTopTwoMatches: number
  topTwoTiedMatches: number
  observedTopTwo: number
  probabilities: number[]
  rounds: Map<number, number>
  versions: Map<string, VersionPairCount>
  replaysLoaded: number
  replaysMissingOrInvalid: number
  suspiciousMatches: SuspiciousMatchRef[]
  residualsA: number[]
  residualsB: number[]
}

interface DirectedTotals {
  opportunities: number
  hostileMoves: number
  kills: number
}

/**
 * Analyzes a season dataset and optional extracted replay features to flag pairs with
 * unusually frequent strict joint 1st-and-2nd finishes relative to approximate Plackett-Luce
 * expectations conditioned on four-player match compositions and pre-round ratings.
 */
export function detectCollusion(
  dataset: SeasonDataset,
  featuresByMatch: ReadonlyMap<number, MatchFeatures>,
  skipped: readonly SkippedReplay[] = [],
  options: CollusionOptions = {},
): CollusionReport {
  const minSharedMatches = options.minSharedMatches ?? DEFAULT_MIN_SHARED_MATCHES
  const minAttackMatches = options.minAttackMatches ?? DEFAULT_MIN_ATTACK_MATCHES
  const alpha = options.alpha ?? DEFAULT_ALPHA
  const temperature = options.temperature ?? DEFAULT_TEMPERATURE
  const mode: DetectorMode = options.mode ?? 'combined'
  const includeLeavePairOut = options.includeLeavePairOut ?? false
  const maxMatchesPerPair = options.maxMatchesPerPair ?? DEFAULT_MAX_SUSPICIOUS_MATCHES
  const includeHouseBots = options.includeHouseBots ?? false

  if (!Number.isSafeInteger(minSharedMatches) || minSharedMatches < 1) {
    throw new Error(`minSharedMatches must be a positive integer, got ${minSharedMatches}`)
  }
  if (!Number.isSafeInteger(minAttackMatches) || minAttackMatches < 1) {
    throw new Error(`minAttackMatches must be a positive integer, got ${minAttackMatches}`)
  }
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    throw new Error(`alpha must be in (0, 1), got ${alpha}`)
  }
  if (!Number.isFinite(temperature) || temperature < 0) {
    throw new Error(`temperature must be finite and non-negative, got ${temperature}`)
  }

  const pairMap = new Map<string, PairAccumulator>()
  const allResiduals = new Map<number, number[]>()
  const directedPairTotals = new Map<string, DirectedTotals>()
  const attackerTotals = new Map<number, DirectedTotals>()
  /** Per-match attack features indexed by attackerUserId for disjoint whole-match Mann-Whitney tests. */
  const attackerMatchRows = new Map<
    number,
    { matchId: number; seats: Set<number>; targets: Map<number, { opp: number; hostile: number }> }[]
  >()
  const lpoMatches: { players: number[]; places: number[] }[] = []
  const sharedMatchSeats = new Map<string, number[][]>()

  const getPair = (u1: number, u2: number): PairAccumulator => {
    const [a, b] = u1 < u2 ? [u1, u2] : [u2, u1]
    const key = `${a}:${b}`
    let acc = pairMap.get(key)
    if (!acc) {
      acc = {
        a,
        b,
        sharedMatches: 0,
        strictTopTwoMatches: 0,
        topTwoTiedMatches: 0,
        observedTopTwo: 0,
        probabilities: [],
        rounds: new Map(),
        versions: new Map(),
        replaysLoaded: 0,
        replaysMissingOrInvalid: 0,
        suspiciousMatches: [],
        residualsA: [],
        residualsB: [],
      }
      pairMap.set(key, acc)
    }
    return acc
  }

  const isEligibleUser = (userId: number) => {
    const participant = dataset.participants.get(userId)
    if (!participant) return false
    return includeHouseBots || participant.kind !== 'house'
  }

  let analyzedMatches = 0
  let voidMatches = 0

  for (const match of dataset.matches) {
    if (match.void) {
      voidMatches++
      continue
    }
    if (match.players.length !== 4 || match.players.some((p) => p.place === null)) continue
    const round = dataset.rounds.get(match.roundId)
    if (!round) continue
    const entrants = match.players.map((p) => round.entrants.get(p.userId))
    if (entrants.some((e) => e === undefined)) continue

    analyzedMatches++
    const ratings = entrants.map((e) => ({ mu: e!.mu, sigma: e!.sigma }))
    const weights = computeMatchWeights(ratings, temperature)
    const places = match.players.map((p) => p.place!)
    const seatUserIds = match.players.map((p) => p.userId)
    lpoMatches.push({ players: seatUserIds, places })
    const actualScores = tieAdjustedPlacementScores(places)
    const expectedScores = expectedPlacementScores(weights)
    const topTwo = strictTopTwoUsers(match)
    const matchFeatures = featuresByMatch.get(match.id)

    for (let seat = 0; seat < 4; seat++) {
      const userId = match.players[seat]!.userId
      const residual = actualScores[seat]! - expectedScores[seat]!
      let list = allResiduals.get(userId)
      if (!list) {
        list = []
        allResiduals.set(userId, list)
      }
      list.push(residual)
    }

    if (matchFeatures) {
      const matchSeatSet = new Set(seatUserIds)
      const byAttacker = new Map<number, Map<number, { opp: number; hostile: number }>>()
      for (const dp of matchFeatures.directedPairs) {
        const key = orderedKey(dp.attackerUserId, dp.targetUserId)
        let tot = directedPairTotals.get(key)
        if (!tot) {
          tot = { opportunities: 0, hostileMoves: 0, kills: 0 }
          directedPairTotals.set(key, tot)
        }
        tot.opportunities += dp.opportunities
        tot.hostileMoves += dp.hostileMoves
        tot.kills += dp.kills

        let aTot = attackerTotals.get(dp.attackerUserId)
        if (!aTot) {
          aTot = { opportunities: 0, hostileMoves: 0, kills: 0 }
          attackerTotals.set(dp.attackerUserId, aTot)
        }
        aTot.opportunities += dp.opportunities
        aTot.hostileMoves += dp.hostileMoves
        aTot.kills += dp.kills

        if (dp.opportunities > 0) {
          let tMap = byAttacker.get(dp.attackerUserId)
          if (!tMap) {
            tMap = new Map()
            byAttacker.set(dp.attackerUserId, tMap)
          }
          tMap.set(dp.targetUserId, { opp: dp.opportunities, hostile: dp.hostileMoves })
        }
      }
      for (const [attackerId, targets] of byAttacker) {
        let rows = attackerMatchRows.get(attackerId)
        if (!rows) {
          rows = []
          attackerMatchRows.set(attackerId, rows)
        }
        rows.push({ matchId: match.id, seats: matchSeatSet, targets })
      }
    }

    for (let i = 0; i < 4; i++) {
      const pI = match.players[i]!
      if (!isEligibleUser(pI.userId)) continue
      for (let j = i + 1; j < 4; j++) {
        const pJ = match.players[j]!
        if (!isEligibleUser(pJ.userId)) continue

        const acc = getPair(pI.userId, pJ.userId)
        acc.sharedMatches++
        acc.rounds.set(match.roundId, (acc.rounds.get(match.roundId) ?? 0) + 1)

        const [seatA, seatB] = pI.userId === acc.a ? [i, j] : [j, i]
        const vA = entrants[seatA]!.version
        const vB = entrants[seatB]!.version
        const vKey = `${vA}:${vB}`
        let vEntry = acc.versions.get(vKey)
        if (!vEntry) {
          vEntry = { versionA: vA, versionB: vB, matches: 0 }
          acc.versions.set(vKey, vEntry)
        }
        vEntry.matches++

        acc.residualsA.push(actualScores[seatA]! - expectedScores[seatA]!)
        acc.residualsB.push(actualScores[seatB]! - expectedScores[seatB]!)

        if (matchFeatures) acc.replaysLoaded++
        else acc.replaysMissingOrInvalid++

        if (topTwo === null) {
          acc.topTwoTiedMatches++
          continue
        }

        acc.strictTopTwoMatches++
        const prob = pairTopTwoProbability(weights, seatA, seatB)
        acc.probabilities.push(prob)
        if (includeLeavePairOut) {
          const pKey = `${acc.a}:${acc.b}`
          let seatsList = sharedMatchSeats.get(pKey)
          if (!seatsList) {
            seatsList = []
            sharedMatchSeats.set(pKey, seatsList)
          }
          seatsList.push(seatUserIds)
        }
        if (topTwo[0] === acc.a && topTwo[1] === acc.b) {
          acc.observedTopTwo++
          const safeProb = Math.max(Number.MIN_VALUE, prob)
          acc.suspiciousMatches.push({
            matchId: match.id,
            roundId: match.roundId,
            url: formatMatchUrl(match.id, options.siteUrl),
            places: [places[seatA]!, places[seatB]!],
            expectedTopTwoProbability: prob,
            surprise: -Math.log(safeProb),
          })
        }
      }
    }
  }

  const eligibleAccumulators: PairAccumulator[] = []
  const insufficientData: InsufficientPair[] = []

  const sortedPairs = [...pairMap.values()].sort((x, y) => x.a - y.a || x.b - y.b)
  for (const acc of sortedPairs) {
    if (acc.strictTopTwoMatches < minSharedMatches) {
      insufficientData.push({
        a: acc.a,
        b: acc.b,
        sharedMatches: acc.sharedMatches,
        strictTopTwoMatches: acc.strictTopTwoMatches,
        topTwoTiedMatches: acc.topTwoTiedMatches,
        reason:
          acc.sharedMatches < minSharedMatches
            ? `Only ${acc.sharedMatches} shared non-void match${acc.sharedMatches === 1 ? '' : 'es'} (need ${minSharedMatches})`
            : `Only ${acc.strictTopTwoMatches} non-tied top-2 match${acc.strictTopTwoMatches === 1 ? '' : 'es'} (need ${minSharedMatches}; ${acc.topTwoTiedMatches} tied)`,
      })
    } else {
      eligibleAccumulators.push(acc)
    }
  }

  const buildAttackComparison = (attacker: number, target: number): AttackComparison | null => {
    const aTot = attackerTotals.get(attacker)
    if (!aTot) return null
    const pairTot = directedPairTotals.get(orderedKey(attacker, target)) ?? { opportunities: 0, hostileMoves: 0, kills: 0 }
    const revTot = directedPairTotals.get(orderedKey(target, attacker)) ?? { opportunities: 0, hostileMoves: 0, kills: 0 }
    const otherOpp = aTot.opportunities - pairTot.opportunities
    const otherHostile = aTot.hostileMoves - pairTot.hostileMoves
    const partnerRate = pairTot.opportunities > 0 ? pairTot.hostileMoves / pairTot.opportunities : null
    const otherRate = otherOpp > 0 ? otherHostile / otherOpp : null

    // Disjoint whole-match cluster rates: matches WITH target vs matches WITHOUT target.
    const partnerMatchRates: number[] = []
    const apartMatchRates: number[] = []
    for (const row of attackerMatchRows.get(attacker) ?? []) {
      if (row.seats.has(target)) {
        const vsPartner = row.targets.get(target)
        if (vsPartner && vsPartner.opp > 0) partnerMatchRates.push(vsPartner.hostile / vsPartner.opp)
      } else {
        let oppSum = 0
        let hostileSum = 0
        for (const t of row.targets.values()) {
          oppSum += t.opp
          hostileSum += t.hostile
        }
        if (oppSum > 0) apartMatchRates.push(hostileSum / oppSum)
      }
    }
    const meanMatchRatePartner =
      partnerMatchRates.length > 0 ? partnerMatchRates.reduce((s, x) => s + x, 0) / partnerMatchRates.length : null
    const meanMatchRateApart =
      apartMatchRates.length > 0 ? apartMatchRates.reduce((s, x) => s + x, 0) / apartMatchRates.length : null
    const pValue =
      partnerMatchRates.length >= minAttackMatches && apartMatchRates.length >= minAttackMatches
        ? mannWhitneyLowerTail(partnerMatchRates, apartMatchRates)
        : null

    return {
      attackerUserId: attacker,
      targetUserId: target,
      partnerOpportunities: pairTot.opportunities,
      partnerHostileMoves: pairTot.hostileMoves,
      partnerRate,
      otherOpportunities: otherOpp,
      otherHostileMoves: otherHostile,
      otherRate,
      rateDifference: partnerRate !== null && otherRate !== null ? partnerRate - otherRate : null,
      partnerMatches: partnerMatchRates.length,
      apartMatches: apartMatchRates.length,
      meanMatchRatePartner,
      meanMatchRateApart,
      pValue,
      killsOnPartner: pairTot.kills,
      killsByPartner: revTot.kills,
    }
  }

  const buildTogetherApart = (userId: number, withResiduals: readonly number[]): TogetherApartSummary => {
    const all = allResiduals.get(userId) ?? []
    const sumAll = all.reduce((s, x) => s + x, 0)
    const sumWith = withResiduals.reduce((s, x) => s + x, 0)
    const matchesTogether = withResiduals.length
    const matchesApart = all.length - matchesTogether
    const meanTogether = matchesTogether > 0 ? sumWith / matchesTogether : null
    const meanApart = matchesApart > 0 ? (sumAll - sumWith) / matchesApart : null
    return {
      userId,
      matchesTogether,
      matchesApart,
      meanResidualTogether: meanTogether,
      meanResidualApart: meanApart,
      lift: meanTogether !== null && meanApart !== null ? meanTogether - meanApart : null,
    }
  }

  const precomputed = eligibleAccumulators.map((acc) => {
    const topTwoPValue = poissonBinomialUpperTail(acc.probabilities, acc.observedTopTwo)
    const available = acc.replaysLoaded > 0
    const aToB = available ? buildAttackComparison(acc.a, acc.b) : null
    const bToA = available ? buildAttackComparison(acc.b, acc.a) : null
    // Mutual avoidance uses the Intersection-Union Test: max(p(A->B), p(B->A)).
    // Valid under arbitrary correlation between the two directed tests.
    const attackAvoidancePValue =
      mode === 'combined' && aToB?.pValue !== null && aToB?.pValue !== undefined && bToA?.pValue !== null && bToA?.pValue !== undefined
        ? Math.max(aToB.pValue, bToA.pValue)
        : null
    const signalsCombined = attackAvoidancePValue !== null ? 2 : 1
    let rawPValue = topTwoPValue
    let primarySignal: 'top2' | 'attack_avoidance' = 'top2'
    if (attackAvoidancePValue !== null) {
      if (attackAvoidancePValue < topTwoPValue) primarySignal = 'attack_avoidance'
      rawPValue = Math.min(1, 2 * Math.min(topTwoPValue, attackAvoidancePValue))
    }
    return { acc, topTwoPValue, available, aToB, bToA, attackAvoidancePValue, signalsCombined, rawPValue, primarySignal }
  })

  const adjustedPValues = holmBonferroni(precomputed.map((entry) => entry.rawPValue))

  const eligible: PairEvidence[] = precomputed.map(({ acc, topTwoPValue, available, aToB, bToA, attackAvoidancePValue, signalsCombined, rawPValue, primarySignal }, idx) => {
    const expected = acc.probabilities.reduce((s, p) => s + p, 0)
    const variance = acc.probabilities.reduce((s, p) => s + p * (1 - p), 0)
    const adjustedPValue = adjustedPValues[idx]!
    const riskRatio = expected > 0 ? acc.observedTopTwo / expected : null
    const riskDifference = (acc.observedTopTwo - expected) / acc.strictTopTwoMatches
    const standardizedResidual = variance > 0 ? (acc.observedTopTwo - expected) / Math.sqrt(variance) : null
    const maxMatchesInRound = Math.max(0, ...acc.rounds.values())
    const versionPairs = [...acc.versions.values()].sort(
      (x, y) => x.versionA - y.versionA || x.versionB - y.versionB,
    )
    const versionChanged = versionPairs.length > 1
    const topTwoSuspicious = acc.observedTopTwo > expected
    const avoidanceSuspicious =
      attackAvoidancePValue !== null &&
      aToB?.meanMatchRatePartner !== null && aToB?.meanMatchRateApart !== null &&
      aToB!.meanMatchRatePartner! < aToB!.meanMatchRateApart! &&
      bToA?.meanMatchRatePartner !== null && bToA?.meanMatchRateApart !== null &&
      bToA!.meanMatchRatePartner! < bToA!.meanMatchRateApart!
    const flagged = adjustedPValue < alpha && (primarySignal === 'top2' ? topTwoSuspicious : avoidanceSuspicious)
    const topMatches = [...acc.suspiciousMatches]
      .sort((x, y) => y.surprise - x.surprise || x.matchId - y.matchId)
      .slice(0, maxMatchesPerPair)

    let leavePairOut: PairEvidence['leavePairOut'] = null
    if (includeLeavePairOut) {
      const { skills, matchesFit } = fitLeavePairOutSkills(lpoMatches, acc.a, acc.b)
      const seatsList = sharedMatchSeats.get(`${acc.a}:${acc.b}`) ?? []
      if (matchesFit > 0 && seatsList.length > 0) {
        const lpoProbs = seatsList.map((seats) => {
          const thetas = seats.map((id) => skills.get(id) ?? 0)
          const maxT = Math.max(...thetas)
          const ws = thetas.map((t) => Math.exp(t - maxT))
          return pairTopTwoProbability(ws, seats.indexOf(acc.a), seats.indexOf(acc.b))
        })
        leavePairOut = {
          expectedTopTwo: lpoProbs.reduce((s, p) => s + p, 0),
          rawPValue: poissonBinomialUpperTail(lpoProbs, acc.observedTopTwo),
          matchesFit,
        }
      }
    }

    const togetherA = buildTogetherApart(acc.a, acc.residualsA)
    const togetherB = buildTogetherApart(acc.b, acc.residualsB)

    const reasons: string[] = []
    if (flagged && primarySignal === 'top2') {
      reasons.push(
        `Joint 1st/2nd finishes (${acc.observedTopTwo}/${acc.strictTopTwoMatches}) exceeded match-strength expectation (${expected.toFixed(2)})`,
      )
    }
    if (flagged && primarySignal === 'attack_avoidance') {
      reasons.push(
        `Both bots showed lower per-match hostile-move rates against each other than in matches apart (IUT p=${attackAvoidancePValue!.toExponential(2)})`,
      )
    }
    if (togetherA.lift !== null && togetherA.lift > 0 && togetherB.lift !== null && togetherB.lift > 0) {
      reasons.push('Both bots averaged higher-than-expected placement residuals when paired together vs apart')
    }
    if (
      available &&
      aToB?.rateDifference !== null && aToB!.rateDifference < 0 &&
      bToA?.rateDifference !== null && bToA!.rateDifference < 0
    ) {
      reasons.push('Supporting replays show lower observed hostile-move rates toward each other than toward other rivals')
    }
    if (versionChanged) {
      reasons.push('At least one bot changed ranked version during this season')
    }
    if (acc.replaysMissingOrInvalid > 0) {
      reasons.push(`${acc.replaysMissingOrInvalid} shared match replay(s) were unavailable or invalid`)
    }

    return {
      a: acc.a,
      b: acc.b,
      sharedMatches: acc.sharedMatches,
      strictTopTwoMatches: acc.strictTopTwoMatches,
      topTwoTiedMatches: acc.topTwoTiedMatches,
      observedTopTwo: acc.observedTopTwo,
      expectedTopTwo: expected,
      varianceTopTwo: variance,
      riskRatio,
      riskDifference,
      standardizedResidual,
      rawPValue,
      topTwoPValue,
      attackAvoidancePValue,
      signalsCombined,
      primarySignal,
      leavePairOut,
      adjustedPValue,
      flagged,
      affectedRounds: acc.rounds.size,
      maxMatchesInRound,
      versionChanged,
      versionPairs,
      replayCoverage: {
        loaded: acc.replaysLoaded,
        missingOrInvalid: acc.replaysMissingOrInvalid,
      },
      attackAvoidance: { available, aToB, bToA },
      togetherVsApart: { a: togetherA, b: togetherB },
      topMatches,
      reasons,
    }
  })

  eligible.sort((x, y) => x.adjustedPValue - y.adjustedPValue || x.rawPValue - y.rawPValue || x.a - y.a || x.b - y.b)
  const flagged = eligible.filter((pair) => pair.flagged)

  // Keep report.participants sorted deterministically by id.
  const participants = [...dataset.participants.values()].sort((x, y) => x.id - y.id)

  return {
    season: dataset.season,
    parameters: {
      minSharedMatches,
      minAttackMatches,
      alpha,
      temperature,
      mode,
      multipleTesting: 'holm-bonferroni',
      withinPairCorrection: 'bonferroni',
      model: 'approximate-plackett-luce-poisson-binomial',
    },
    summary: {
      totalMatches: dataset.matches.length,
      analyzedMatches,
      voidMatches,
      unavailableReplays: countSkippedByStatus(skipped, 'unavailable'),
      incompatibleReplays: countSkippedByStatus(skipped, 'incompatible'),
      invalidReplays: countSkippedByStatus(skipped, 'invalid'),
      eligiblePairs: eligible.length,
      flaggedPairs: flagged.length,
      insufficientDataPairs: insufficientData.length,
    },
    disclaimer: ADVISORY_DISCLAIMER,
    flagged,
    eligible,
    insufficientData,
    skipped: [...skipped].sort((x, y) => x.matchId - y.matchId),
    participants,
  }
}

/** Strips terminal escape/control/bidi characters from untrusted strings before printing. */
const clean = (text: string) => text.replaceAll('\t', '  ').replace(/[\p{Cc}\p{Cf}]/gu, '?').slice(0, 120)

function fmtPct(rate: number | null): string {
  return rate === null ? 'n/a' : `${(rate * 100).toFixed(1)}%`
}

function fmtSigned(value: number | null, digits = 3): string {
  if (value === null) return 'n/a'
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`
}

function formatAttackLine(label: string, cmp: AttackComparison | null): string {
  if (!cmp) return `  attack ${label}: replay features unavailable`
  const partner = `${cmp.partnerHostileMoves}/${cmp.partnerOpportunities} (${fmtPct(cmp.partnerRate)})`
  const others = `${cmp.otherHostileMoves}/${cmp.otherOpportunities} (${fmtPct(cmp.otherRate)})`
  const mw = cmp.pValue === null ? `n=${cmp.partnerMatches}/${cmp.apartMatches}` : `MW p=${cmp.pValue.toExponential(2)}, n=${cmp.partnerMatches}/${cmp.apartMatches}`
  return `  attack ${label}: ${partner} vs others ${others}, diff ${fmtSigned(cmp.rateDifference)}, ${mw}, kills ${cmp.killsOnPartner}`
}

export function formatCollusionReport(
  report: CollusionReport,
  options: { showInsufficient?: boolean } = {},
): string {
  const { summary, parameters } = report
  const participantMap = new Map(report.participants.map((p) => [p.id, p]))
  const labelOf = (id: number) => {
    const p = participantMap.get(id)
    if (!p) return `player #${id}`
    if (p.kind === 'deleted') return `deleted player #${id}`
    if (p.kind === 'house') return `house bot ${clean(p.house ?? String(id))} (#${id})`
    return `player #${id} (${p.kind})`
  }

  const lines: string[] = [
    `Season ${report.season.id} (${clean(report.season.game)}) collusion check`,
    `Matches: ${summary.analyzedMatches} analyzed, ${summary.voidMatches} void, ` +
      `${summary.unavailableReplays} unavailable, ${summary.incompatibleReplays} incompatible, ${summary.invalidReplays} invalid`,
    `Pairs: ${summary.eligiblePairs} eligible, ${summary.flaggedPairs} flagged, ${summary.insufficientDataPairs} insufficient data`,
    `Parameters: minSharedMatches=${parameters.minSharedMatches}, alpha=${parameters.alpha}, ` +
      `temperature=${parameters.temperature}, correction=${parameters.multipleTesting}`,
    report.disclaimer,
  ]

  if (report.flagged.length === 0) {
    lines.push('', 'No pairs exceeded the adjusted threshold.')
  } else {
    for (const pair of report.flagged.slice(0, DEFAULT_MAX_REPORTED_PAIRS)) {
      const versionInfo = pair.versionPairs.map((v) => `v${v.versionA}/v${v.versionB}:${v.matches}`).join(', ')
      lines.push(
        '',
        `FLAGGED  ${labelOf(pair.a)} and ${labelOf(pair.b)}`,
        `  shared matches: ${pair.sharedMatches} (${pair.strictTopTwoMatches} strict top-2, ${pair.topTwoTiedMatches} tied top-2)`,
        `  joint 1st/2nd: ${pair.observedTopTwo} observed vs ${pair.expectedTopTwo.toFixed(2)} expected ` +
          `(RR ${pair.riskRatio === null ? 'n/a' : pair.riskRatio.toFixed(2)}, RD ${fmtSigned(pair.riskDifference)}, ` +
          `z ${fmtSigned(pair.standardizedResidual, 2)})`,
        `  p-value: primary=${pair.primarySignal}, top2=${pair.topTwoPValue.toExponential(2)}, ` +
          `avoid=${pair.attackAvoidancePValue === null ? 'n/a' : pair.attackAvoidancePValue.toExponential(2)}, ` +
          `combined(K=${pair.signalsCombined})=${pair.rawPValue.toExponential(2)}, ` +
          `Holm-adjusted=${pair.adjustedPValue.toExponential(2)}`,
        `  rounds: ${pair.affectedRounds} (max ${pair.maxMatchesInRound} in one round), versions: ${versionInfo}`,
        `  replays: ${pair.replayCoverage.loaded} loaded, ${pair.replayCoverage.missingOrInvalid} missing/invalid`,
        `  together vs apart residual: #${pair.a} ${fmtSigned(pair.togetherVsApart.a.lift)}, #${pair.b} ${fmtSigned(pair.togetherVsApart.b.lift)}`,
        formatAttackLine(`#${pair.a}->#${pair.b}`, pair.attackAvoidance.aToB),
        formatAttackLine(`#${pair.b}->#${pair.a}`, pair.attackAvoidance.bToA),
      )
      for (const reason of pair.reasons) lines.push(`  reason: ${clean(reason)}`)
      if (pair.topMatches.length > 0) {
        lines.push('  most surprising matches:')
        for (const m of pair.topMatches) {
          lines.push(
            `    ${clean(m.url)} (round ${m.roundId}, places ${m.places[0]}/${m.places[1]}, ` +
              `p=${m.expectedTopTwoProbability.toFixed(3)}, surprise=${m.surprise.toFixed(2)})`,
          )
        }
      }
    }
    if (report.flagged.length > DEFAULT_MAX_REPORTED_PAIRS) {
      lines.push('', `And ${report.flagged.length - DEFAULT_MAX_REPORTED_PAIRS} more flagged pairs.`)
    }
  }

  if (options.showInsufficient && report.insufficientData.length > 0) {
    lines.push('', 'Insufficient data:')
    for (const item of report.insufficientData.slice(0, DEFAULT_MAX_REPORTED_PAIRS)) {
      lines.push(`  #${item.a} and #${item.b}: ${clean(item.reason)}`)
    }
    if (report.insufficientData.length > DEFAULT_MAX_REPORTED_PAIRS) {
      lines.push(`  And ${report.insufficientData.length - DEFAULT_MAX_REPORTED_PAIRS} more pairs.`)
    }
  }

  if (report.skipped.length > 0) {
    const sample = report.skipped
      .slice(0, 10)
      .map((s) => `${s.matchId} (${s.status})`)
      .join(', ')
    lines.push('', `Skipped matches (${report.skipped.length}): ${clean(sample)}${report.skipped.length > 10 ? ', ...' : ''}`)
  }

  return lines.join('\n')
}
