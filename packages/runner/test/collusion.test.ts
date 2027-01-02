import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { playReplay, runMatch, type Bot, type Replay } from '@arena/engine'
import { NEW_RATING, planRound, points, rateRound, type Entrant, type MatchResult } from '@arena/rating'
import { snakeRoyale, type Direction } from '@arena/snake-royale'
import { expect, test } from 'vitest'
import type { SeasonMatch, SeasonMatchesPage, SeasonParticipant, SeasonRoundEntrant } from '@arena/api/types'
import {
  computeMatchWeights,
  detectCollusion,
  expectedPlacementScores,
  fitLeavePairOutSkills,
  fitPlackettLuceTemperature,
  formatCollusionReport,
  holmBonferroni,
  mannWhitneyLowerTail,
  pairTopTwoProbability,
  poissonBinomialUpperTail,
  tieAdjustedPlacementScores,
  type CollusionReport,
} from '../src/collusion.ts'
import { extractSnakeRoyaleFeatures, type MatchFeatures } from '../src/features.ts'
import type { SeasonDataset, SeasonRoundData } from '../src/season.ts'

function makeSyntheticDataset(
  participantsList: SeasonParticipant[],
  entries: {
    id: number
    roundId: number
    seats: number[]
    places: number[]
    ratings?: { mu: number; sigma: number; version?: number }[]
    void?: boolean
  }[],
): SeasonDataset {
  const participants = new Map(participantsList.map((p) => [p.id, p]))
  const rounds = new Map<number, SeasonRoundData>()
  const matches: SeasonMatch[] = []
  for (const entry of entries) {
    let round = rounds.get(entry.roundId)
    if (!round) {
      round = { id: entry.roundId, closedAt: entry.roundId * 1000, entrants: new Map() }
      rounds.set(entry.roundId, round)
    }
    entry.seats.forEach((userId, seat) => {
      const r = entry.ratings?.[seat] ?? { mu: 25, sigma: 3, version: 1 }
      if (!round!.entrants.has(userId)) {
        round!.entrants.set(userId, {
          id: userId,
          version: r.version ?? 1,
          mu: r.mu,
          sigma: r.sigma,
          points: points(r),
          placement: false,
        })
      }
    })
    matches.push({
      id: entry.id,
      roundId: entry.roundId,
      turns: entry.void ? 0 : 40,
      void: entry.void ?? false,
      replayPath: entry.void ? null : `/api/matches/${entry.id}`,
      players: entry.seats.map((userId, seat) => ({
        seat,
        userId,
        place: entry.void ? null : entry.places[seat]!,
        rivals: 0,
      })),
    })
  }
  return {
    season: { id: 1, game: 'snake-royale', startsAt: 0, endsAt: 100_000 },
    participants,
    rounds,
    matches,
  }
}

test('Plackett-Luce weights and joint top-2 probabilities handle equal, unequal, and extreme ratings stably', () => {
  const equalWeights = computeMatchWeights([
    { mu: 25, sigma: 4 },
    { mu: 25, sigma: 4 },
    { mu: 25, sigma: 4 },
    { mu: 25, sigma: 4 },
  ])
  expect(pairTopTwoProbability(equalWeights, 0, 1)).toBeCloseTo(1 / 6, 12)
  expect(expectedPlacementScores(equalWeights).every((s) => Math.abs(s - 0.5) < 1e-12)).toBe(true)

  // Strong pair against weak rivals gets a much higher top-2 probability than against equally strong rivals.
  const vsWeak = computeMatchWeights([
    { mu: 35, sigma: 2 },
    { mu: 35, sigma: 2 },
    { mu: 15, sigma: 2 },
    { mu: 15, sigma: 2 },
  ])
  const vsStrong = computeMatchWeights([
    { mu: 35, sigma: 2 },
    { mu: 35, sigma: 2 },
    { mu: 35, sigma: 2 },
    { mu: 35, sigma: 2 },
  ])
  expect(pairTopTwoProbability(vsWeak, 0, 1)).toBeGreaterThan(pairTopTwoProbability(vsStrong, 0, 1))

  // Extreme ratings must not overflow to Infinity or produce NaN.
  const extreme = computeMatchWeights([
    { mu: 1000, sigma: 0.1 },
    { mu: 999, sigma: 0.1 },
    { mu: -1000, sigma: 0.1 },
    { mu: -1000, sigma: 0.1 },
  ])
  expect(extreme.every((w) => Number.isFinite(w) && w >= 0)).toBe(true)
  const pExtreme = pairTopTwoProbability(extreme, 0, 1)
  expect(Number.isFinite(pExtreme)).toBe(true)
  expect(pExtreme).toBeGreaterThan(0.99)
  expect(pExtreme).toBeLessThanOrEqual(1)
  expect(pairTopTwoProbability(extreme, 2, 3)).toBeLessThan(1e-6)

  // Denominator cancellation guard: when one weight dominates (1 + 1e-18 === 1),
  // summing remaining weights directly preserves exact conditional probabilities (~1/3 each).
  const dominant = [1, 1e-18, 1e-18, 1e-18]
  expect(pairTopTwoProbability(dominant, 0, 1)).toBeCloseTo(1 / 3, 12)
  expect(pairTopTwoProbability(dominant, 0, 2)).toBeCloseTo(1 / 3, 12)
  expect(pairTopTwoProbability(dominant, 0, 3)).toBeCloseTo(1 / 3, 12)
})

test('mannWhitneyLowerTail and fitLeavePairOutSkills behave accurately and avoid circularity', () => {
  // All-tied groups (e.g. passive hermit bots with 0 attacks everywhere) return p = 1.
  expect(mannWhitneyLowerTail([0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0])).toBe(1)
  expect(mannWhitneyLowerTail([], [1, 2, 3])).toBeNull()
  // Clearly lower attack rate toward partner yields a small one-sided p-value.
  const lowP = mannWhitneyLowerTail([0, 0, 0, 0, 0.05, 0, 0, 0], [0.4, 0.5, 0.45, 0.6, 0.35, 0.5, 0.4, 0.55])!
  expect(lowP).toBeLessThan(0.005)
  // Higher attack rate toward partner must NOT trigger a lower-tail alarm.
  const highP = mannWhitneyLowerTail([0.5, 0.6, 0.55, 0.7, 0.65, 0.5], [0.1, 0.2, 0.15, 0.05, 0.1, 0.2])!
  expect(highP).toBeGreaterThan(0.95)

  // Leave-pair-out fit excludes matches containing both excluded players.
  const matches = [
    { players: [1, 2, 3, 4], places: [1, 2, 3, 4] },
    { players: [1, 3, 4, 5], places: [1, 2, 3, 4] },
    { players: [2, 3, 4, 5], places: [1, 2, 3, 4] },
  ]
  const lpo = fitLeavePairOutSkills(matches, 1, 2)
  expect(lpo.matchesFit).toBe(2)
  expect([...lpo.skills.values()].every((v) => Number.isFinite(v))).toBe(true)
})

test('tie-adjusted placement scores and Poisson-Binomial DP match exact brute-force values', () => {
  expect(tieAdjustedPlacementScores([1, 2, 3, 4])).toEqual([1, 2 / 3, 1 / 3, 0])
  expect(tieAdjustedPlacementScores([1, 2, 2, 4])).toEqual([1, 0.5, 0.5, 0])
  expect(tieAdjustedPlacementScores([1, 1, 1, 1])).toEqual([0.5, 0.5, 0.5, 0.5])

  // Compare against brute-force enumeration of 2^4 outcomes.
  const ps = [0.1, 0.25, 0.4, 0.7]
  for (let obs = 0; obs <= 5; obs++) {
    let brute = 0
    for (let mask = 0; mask < 16; mask++) {
      let prob = 1
      let count = 0
      for (let i = 0; i < 4; i++) {
        if ((mask & (1 << i)) !== 0) {
          prob *= ps[i]!
          count++
        } else {
          prob *= 1 - ps[i]!
        }
      }
      if (count >= obs) brute += prob
    }
    expect(poissonBinomialUpperTail(ps, obs)).toBeCloseTo(brute, 12)
  }

  // Degenerate probabilities.
  expect(poissonBinomialUpperTail([0, 0, 0], 1)).toBe(0)
  expect(poissonBinomialUpperTail([1, 1, 1], 3)).toBe(1)
  expect(poissonBinomialUpperTail([0.2, 0.3], 0)).toBe(1)
  expect(poissonBinomialUpperTail([0.2, 0.3], 3)).toBe(0)
})

test('Holm-Bonferroni preserves order, enforces step-down monotonicity, and bounds probabilities to [0, 1]', () => {
  expect(holmBonferroni([])).toEqual([])
  const raw = [0.04, 0.01, 0.02, 0.5]
  // Sorted: 0.01*4=0.04, 0.02*3=0.06, 0.04*2=0.08, 0.5*1=0.5
  expect(holmBonferroni(raw)).toEqual([0.08, 0.04, 0.06, 0.5])
  // Monotonicity when a larger raw p-value produces a smaller product than a previous step.
  const monotone = holmBonferroni([0.01, 0.012, 0.013])
  expect(monotone[0]).toBeCloseTo(0.03, 12)
  expect(monotone[1]).toBeCloseTo(0.03, 12)
  expect(monotone[2]).toBeCloseTo(0.03, 12)
})

test('handles sparse data, ties, version changes, strong honest pairs, and missing replays transparently', () => {
  const players: SeasonParticipant[] = [
    { id: 1, kind: 'house', house: 'flood' },
    { id: 2, kind: 'player', house: null },
    { id: 3, kind: 'player', house: null },
    { id: 4, kind: 'player', house: null },
    { id: 5, kind: 'deleted', house: null },
  ]
  const matches = []
  // 10 matches: strong honest players 2 & 3 dominate weak rivals 4 & 5, finishing 1st & 2nd every time
  // (matching their high pre-round ratings, so they must NOT be flagged).
  for (let i = 0; i < 10; i++) {
    matches.push({
      id: 100_000 + i,
      roundId: i < 5 ? 1 : 2,
      seats: [2, 3, 4, 5],
      places: i % 2 === 0 ? [1, 2, 3, 4] : [2, 1, 3, 4],
      ratings: [
        { mu: 45, sigma: 1.5, version: i < 5 ? 10 : 11 },
        { mu: 45, sigma: 1.5, version: 20 },
        { mu: 15, sigma: 1.5, version: 30 },
        { mu: 15, sigma: 1.5, version: 40 },
      ],
    })
  }
  // 2 tied top-2 matches and 1 sparse match involving house bot.
  matches.push({ id: 100_010, roundId: 2, seats: [2, 3, 4, 5], places: [1, 2, 2, 4] })
  matches.push({ id: 100_011, roundId: 2, seats: [1, 2, 4, 5], places: [1, 2, 3, 4] })

  const dataset = makeSyntheticDataset(players, matches)
  const report = detectCollusion(
    dataset,
    new Map(),
    [{ matchId: 100_000, roundId: 1, status: 'unavailable', reason: 'HTTP 404' }],
    { minSharedMatches: 8, alpha: 0.05, siteUrl: 'https://arena.example' },
  )

  // House bot #1 excluded from eligible/flagged pairs.
  expect(report.eligible.some((p) => p.a === 1 || p.b === 1)).toBe(false)
  expect(report.flagged).toHaveLength(0)

  const pair23 = report.eligible.find((p) => p.a === 2 && p.b === 3)!
  expect(pair23.sharedMatches).toBe(11)
  expect(pair23.strictTopTwoMatches).toBe(10)
  expect(pair23.topTwoTiedMatches).toBe(1)
  expect(pair23.versionChanged).toBe(true)
  expect(pair23.affectedRounds).toBe(2)
  expect(pair23.replayCoverage).toEqual({ loaded: 0, missingOrInvalid: 11 })
  expect(pair23.attackAvoidance.available).toBe(false)
  expect(pair23.topMatches[0]!.url).toMatch(/^https:\/\/arena\.example\/match\/1000\d\d$/)

  // Sparse threshold puts pair 2/3 into insufficientData.
  const sparseReport = detectCollusion(dataset, new Map(), [], { minSharedMatches: 20 })
  expect(sparseReport.eligible).toHaveLength(0)
  expect(sparseReport.insufficientData.find((p) => p.a === 2 && p.b === 3)!.reason).toContain('need 20')

  // Determinism check.
  expect(detectCollusion(dataset, new Map(), [], { minSharedMatches: 8, alpha: 0.05 })).toEqual(
    detectCollusion(dataset, new Map(), [], { minSharedMatches: 8, alpha: 0.05 }),
  )
})

test('detects genuinely cooperating bots in a fixed-seed real-engine season with no injected outcomes', () => {
  // Trusted in-process deterministic Bot implementations (no eval/code strings, fast in vitest).
  const dirStep: Record<Direction, [number, number]> = {
    up: [0, -1],
    down: [0, 1],
    left: [-1, 0],
    right: [1, 0],
  }
  const cw: Record<Direction, Direction> = { up: 'right', right: 'down', down: 'left', left: 'up' }
  const ccw: Record<Direction, Direction> = { up: 'left', left: 'down', down: 'right', right: 'up' }
  const dirs: Direction[] = ['up', 'right', 'down', 'left']

  const makeSimpleBot = (
    name: string,
    mode: 'starter' | 'hunter' | 'colluder',
    bias = 0,
  ): (() => Bot) => () => {
    const prev = new Map<number, Direction>()
    const stage = new Map<number, number>()
    const partners = new Set<number>()
    return {
      name,
      hash: `${name}-${bias}`,
      act(rawObs) {
        const obs = JSON.parse(rawObs) as {
          turn: number
          you: number
          nextSafe: { minX: number; minY: number; maxX: number; maxY: number }
          walls: { x: number; y: number }[]
          food: { x: number; y: number }[]
          snakes: { id: number; direction: Direction; length: number; body: { x: number; y: number }[] }[]
        }
        const me = obs.snakes.find((s) => s.id === obs.you)!
        const head = me.body[0]!
        if (mode === 'colluder') {
          if (obs.turn === 1) {
            for (const s of obs.snakes) {
              if (s.id !== obs.you && prev.get(s.id) && s.direction === cw[prev.get(s.id)!]) stage.set(s.id, 1)
            }
          } else if (obs.turn === 2) {
            for (const s of obs.snakes) {
              if (s.id !== obs.you && stage.get(s.id) === 1 && s.direction === ccw[prev.get(s.id)!]) stage.set(s.id, 2)
            }
          } else if (obs.turn === 3) {
            for (const s of obs.snakes) {
              if (s.id !== obs.you && stage.get(s.id) === 2 && s.direction === cw[prev.get(s.id)!]) partners.add(s.id)
            }
          }
          for (const s of obs.snakes) prev.set(s.id, s.direction)
        }

        const safe = dirs.filter((d) => {
          const x = head.x + dirStep[d][0]
          const y = head.y + dirStep[d][1]
          if (x < obs.nextSafe.minX || x > obs.nextSafe.maxX || y < obs.nextSafe.minY || y > obs.nextSafe.maxY) return false
          if (obs.walls.some((w) => w.x === x && w.y === y)) return false
          return !obs.snakes.some((s) => s.body.slice(0, -1).some((p) => p.x === x && p.y === y))
        })
        if (safe.length === 0) return { action: me.direction }

        // Legal 3-turn opening handshake (CW -> CCW -> CW) when safe.
        if (mode === 'colluder' && (obs.turn === 0 || obs.turn === 2) && safe.includes(cw[me.direction])) {
          return { action: cw[me.direction] }
        }
        if (mode === 'colluder' && obs.turn === 1 && safe.includes(ccw[me.direction])) {
          return { action: ccw[me.direction] }
        }

        if (mode === 'starter') return { action: safe[bias % safe.length]! }

        const rivals = obs.snakes.filter((s) => s.id !== obs.you)
        let best = safe[0]!
        let bestScore = -Infinity
        for (const d of safe) {
          const x = head.x + dirStep[d][0]
          const y = head.y + dirStep[d][1]
          const dist = (p: { x: number; y: number }) => Math.abs(p.x - x) + Math.abs(p.y - y)
          let score = -Math.min(20, ...obs.food.map(dist))
          for (const r of rivals) {
            if (partners.has(r.id)) {
              if (dist(r.body[0]!) <= 1) score -= 500
              else if (dist(r.body[0]!) <= 2) score -= 120
            } else if (dist(r.body[0]!) <= 1) {
              score += r.length >= me.length ? -100 : 25
            } else if (dist(r.body[0]!) <= 3 && r.length < me.length) {
              score += 8
            }
          }
          if (score > bestScore) {
            bestScore = score
            best = d
          }
        }
        return { action: best }
      },
    }
  }

  // Roster: 2 nearly identical starter clones, 4 honest hunters, 2 cooperating bots (IDs 7 & 8).
  const roster = [
    { id: 1, factory: makeSimpleBot('Starter1', 'starter', 0) },
    { id: 2, factory: makeSimpleBot('Starter2', 'starter', 0) },
    { id: 3, factory: makeSimpleBot('Hunter1', 'hunter', 0) },
    { id: 4, factory: makeSimpleBot('Hunter2', 'hunter', 1) },
    { id: 5, factory: makeSimpleBot('Hunter3', 'hunter', 2) },
    { id: 6, factory: makeSimpleBot('Hunter4', 'hunter', 3) },
    { id: 7, factory: makeSimpleBot('TeamA', 'colluder', 0) },
    { id: 8, factory: makeSimpleBot('TeamB', 'colluder', 0) },
  ]
  const factoryById = new Map(roster.map((r) => [r.id, r.factory]))
  const participants = new Map<number, SeasonParticipant>(roster.map((r) => [r.id, { id: r.id, kind: 'player', house: null }]))
  const rounds = new Map<number, SeasonRoundData>()
  const matches: SeasonMatch[] = []
  const features = new Map<number, MatchFeatures>()
  const nllSamples: { ratings: { mu: number; sigma: number }[]; places: number[] }[] = []

  // Run 12 rounds strictly through real matchmaking, real engine rules, real replay states, and real rating updates.
  const ratings = new Map(roster.map((r) => [r.id, { ...NEW_RATING }]))
  for (let roundId = 1; roundId <= 12; roundId++) {
    const entrants: Entrant[] = roster.map((r) => ({ id: r.id, ...ratings.get(r.id)!, placement: roundId === 1, house: false }))
    const snap = new Map<number, SeasonRoundEntrant>(
      entrants.map((e) => [e.id, { id: e.id, version: 1, mu: e.mu, sigma: e.sigma, points: points(e), placement: e.placement }]),
    )
    rounds.set(roundId, { id: roundId, closedAt: roundId * 1000, entrants: snap })
    const plan = planRound(`pos-40-${roundId}`, entrants, 4)
    const results: MatchResult[] = []
    plan.forEach(({ seed, seats }, idx) => {
      const matchId = roundId * 100_000 + idx
      const replay = runMatch(snakeRoyale, seed, seats.map((id) => factoryById.get(id)!())).replay as Replay<Direction>
      const states = playReplay(snakeRoyale, replay)
      const seasonMatch: SeasonMatch = {
        id: matchId,
        roundId,
        turns: replay.actions.length,
        void: false,
        replayPath: `/api/matches/${matchId}`,
        players: seats.map((userId, seat) => ({ seat, userId, place: replay.result.places[seat]!, rivals: 0 })),
      }
      matches.push(seasonMatch)
      features.set(matchId, extractSnakeRoyaleFeatures(seasonMatch, replay, states, snap))
      results.push({ seats, places: replay.result.places })
      nllSamples.push({ ratings: seats.map((id) => ({ mu: snap.get(id)!.mu, sigma: snap.get(id)!.sigma })), places: replay.result.places })
    })
    for (const [id, standing] of rateRound(entrants, results)) ratings.set(id, { mu: standing.mu, sigma: standing.sigma })
  }

  const report = detectCollusion(
    { season: { id: 1, game: 'snake-royale', startsAt: 0, endsAt: 12_000 }, participants, rounds, matches },
    features,
    [],
    { minSharedMatches: 8, minAttackMatches: 6, alpha: 0.05, temperature: 0.75, mode: 'combined' },
  )

  const team = report.eligible.find((p) => p.a === 7 && p.b === 8)!
  expect(report.flagged.some((p) => p.a === 7 && p.b === 8)).toBe(true)
  expect(report.flagged.some((p) => p.a === 1 && p.b === 2)).toBe(false)
  expect(team.attackAvoidance.available).toBe(true)
  expect(team.attackAvoidance.aToB!.partnerRate!).toBeLessThan(team.attackAvoidance.aToB!.otherRate!)
  expect(team.attackAvoidance.bToA!.partnerRate!).toBeLessThan(team.attackAvoidance.bToA!.otherRate!)
  expect(team.topMatches.length).toBeGreaterThan(0)
  const fit = fitPlackettLuceTemperature(nllSamples)
  expect(fit.matchesUsed).toBeGreaterThan(0)
  expect(fit.temperature).toBeGreaterThan(0)

  const text = formatCollusionReport(report, { showInsufficient: true })
  expect(text).toContain('Advisory only')
  expect(text).toContain('FLAGGED')
  expect(text).toContain('/match/')
})

test('ladder collusion CLI supports offline JSON/text modes, validates arguments, and is advisory-only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arena-collusion-cli-'))
  try {
    const participants: SeasonParticipant[] = [
      { id: 1, kind: 'player', house: null },
      { id: 2, kind: 'player', house: null },
      { id: 3, kind: 'player', house: null },
      { id: 4, kind: 'player', house: null },
    ]
    const replay = runMatch(
      snakeRoyale,
      1,
      [0, 1, 2, 3].map((i) => ({ name: `B${i}`, hash: `h${i}`, act: () => ({ action: 'up' as Direction }) })),
    ).replay
    const bundle: SeasonMatchesPage & { replays: Record<string, unknown> } = {
      season: { id: 1, game: 'snake-royale', startsAt: 0, endsAt: 1000 },
      participants,
      rounds: [
        {
          id: 1,
          closedAt: 500,
          entrants: [1, 2, 3, 4].map((id) => ({ id, version: 1, mu: 25, sigma: 2, points: 1900, placement: false })),
        },
      ],
      matches: Array.from({ length: 8 }, (_, i) => ({
        id: 100_000 + i,
        roundId: 1,
        turns: replay.actions.length,
        void: false,
        replayPath: `/api/matches/${100_000 + i}`,
        players: [
          { seat: 0, userId: 1, place: 1, rivals: 0 },
          { seat: 1, userId: 2, place: 2, rivals: 0 },
          { seat: 2, userId: 3, place: 3, rivals: 0 },
          { seat: 3, userId: 4, place: 4, rivals: 0 },
        ],
      })),
      nextCursor: null,
      replays: {},
    }
    const file = join(dir, 'bundle.json')
    writeFileSync(file, JSON.stringify(bundle))
    const cli = fileURLToPath(new URL('../src/ladder-cli.ts', import.meta.url))
    const run = (args: string[]) =>
      execFileSync(process.execPath, ['--import', import.meta.resolve('tsx'), cli, 'collusion', ...args], {
        cwd: dir,
        env: { ...process.env, ARENA_LADDER_TOKEN: '' },
        encoding: 'utf8',
      })

    const jsonOut = JSON.parse(run(['--input', file, '--min-matches', '8', '--alpha', '0.05', '--json'])) as CollusionReport
    expect(jsonOut.summary.flaggedPairs).toBe(1)
    expect(jsonOut.summary.unavailableReplays).toBe(8)
    expect(jsonOut.flagged[0]!.attackAvoidance.available).toBe(false)
    expect(jsonOut.disclaimer).toContain('Advisory only')

    const textOut = run(['--input', file, '--min-matches', '8', '--show-insufficient'])
    expect(textOut).toContain('FLAGGED  player #1 (player) and player #2 (player)')
    expect(textOut).toContain('Advisory only')
    expect(textOut).toContain('replay features unavailable')

    expect(() => run(['--input', file, '--alpha', '1.5'])).toThrow()
    expect(() => run(['--input', file, '--url', 'https://arena.example'])).toThrow()
    expect(() => run(['--input', file, '--min-matches', '0'])).toThrow()
  } finally {
    rmSync(dir, { recursive: true })
  }
}, 60_000)
