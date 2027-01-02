/**
 * Deterministic, descriptive feature extraction from validated Snake Royale replay states.
 *
 * Aggregation defaults to whole-match totals per directed pair and tactical stratum.
 * Encounter episodes are recorded for diagnostics only and must not be treated as
 * independent observations. A hostile-move heuristic reflects observable spatial risk
 * and never proves intentional targeting.
 */
import type { Replay } from '@arena/engine'
import type { SeasonMatch, SeasonRoundEntrant } from '@arena/api/types'
import { inside, type Area, type Cause, type Direction, type Point, type State } from '@arena/snake-royale'

const STEPS: Record<Direction, Point> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
}
const DIRECTIONS: readonly Direction[] = ['up', 'down', 'left', 'right']
const OPPOSITE: Record<Direction, Direction> = { up: 'down', down: 'up', left: 'right', right: 'left' }

/** Matches games/snake-royale/src/rules.ts shrink schedule. */
const SHRINK_START = 20
const SHRINK_EVERY = 5
const EARLY_PHASE_END_TURN = 25
const EPISODE_GAP_TURNS = 3

export type OpportunityKind = 'head_contest' | 'close_pressure'
export type LengthRelation = 'longer' | 'equal' | 'shorter'
export type MatchPhase = 'early' | 'late'

export interface StratumKey {
  kind: OpportunityKind
  lengthRelation: LengthRelation
  phase: MatchPhase
}

export interface DirectedStratumCounts {
  kind: OpportunityKind
  lengthRelation: LengthRelation
  phase: MatchPhase
  opportunities: number
  hostileMoves: number
  /** Count of opportunities where at least one other living rival also had a hostile move available. */
  multiTargetOpportunities: number
}

export interface DirectedPairMatchFeatures {
  attackerSeat: number
  targetSeat: number
  attackerUserId: number
  targetUserId: number
  /** Whole-match totals across all strata and kinds (default clustering unit). */
  opportunities: number
  hostileMoves: number
  headContestOpportunities: number
  headContestMoves: number
  closePressureOpportunities: number
  closePressureMoves: number
  /** Descriptive count of separated encounter episodes (gap >= 3 turns). Not independent observations. */
  episodes: number
  /** Number of kills of targetSeat attributed to attackerSeat by the game engine. */
  kills: number
  strata: DirectedStratumCounts[]
}

export interface KillEvent {
  turn: number
  victimSeat: number
  victimUserId: number
  cause: Cause
  bySeat: number | null
  byUserId: number | null
}

export interface MatchPlayerFeatures {
  seat: number
  userId: number
  place: number
  tiedWith: number[]
  finalLength: number
  deathTurn: number | null
  deathCause: Cause | null
  killedByUserId: number | null
  preRound: {
    version: number
    mu: number
    sigma: number
    points: number
    placement: boolean
  } | null
}

export interface MatchFeatures {
  matchId: number
  roundId: number
  map: string
  width: number
  height: number
  turns: number
  players: MatchPlayerFeatures[]
  /** Unordered pairs of participants that tied for a placement (same place integer). */
  ties: [number, number][]
  /** Strict top-2 user IDs (sorted ascending) only when exactly two players finish in places <= 2. */
  strictTopTwo: [number, number] | null
  kills: KillEvent[]
  /** Directed pair totals for all ordered (attacker, target) pairs with seat != seat. */
  directedPairs: DirectedPairMatchFeatures[]
}

const movePoint = (p: Point, d: Direction): Point => ({ x: p.x + STEPS[d].x, y: p.y + STEPS[d].y })
const pointKey = (p: Point, width: number) => p.y * width + p.x
const manhattan = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

/** Matches rules.ts: returns 1 when the safe area shrinks at the end of `turn`. */
function shrinksIn(turn: number): number {
  return turn < SHRINK_START ? SHRINK_START - turn : SHRINK_EVERY - ((turn - SHRINK_START) % SHRINK_EVERY)
}

function activeArea(state: State): Area {
  return shrinksIn(state.turn) === 1 ? state.nextSafe : state.safe
}

function effectiveDirection(current: Direction, action: Direction | null): Direction | null {
  if (action === null) return null
  return action === OPPOSITE[current] ? current : action
}

function nonReversingDirections(current: Direction): Direction[] {
  return DIRECTIONS.filter((d) => d !== OPPOSITE[current])
}

function lengthRelation(attackerLength: number, targetLength: number): LengthRelation {
  if (attackerLength > targetLength) return 'longer'
  if (attackerLength < targetLength) return 'shorter'
  return 'equal'
}

function phaseOf(turn: number): MatchPhase {
  return turn <= EARLY_PHASE_END_TURN ? 'early' : 'late'
}

interface TurnGeometry {
  safeMovesBySeat: Map<number, { direction: Direction; nextHead: Point }[]>
  reachableBySeat: Map<number, Set<number>>
}

/**
 * Computes each living snake's approximately safe non-reversing moves on `state`:
 * - Respects non-reversing direction rules.
 * - Uses `nextSafe` on shrink turns, `safe` otherwise.
 * - Excludes walls and guaranteed-occupied body segments (`body.slice(0, -1)`).
 * - Accounts for simultaneous tail movement: a rival's tail is treated as blocked if
 *   that rival has any effective move landing on food this turn.
 * - Does NOT guarantee survival against simultaneous head-on collisions or future traps.
 */
function analyzeTurnGeometry(state: State): TurnGeometry {
  const { width } = state
  const area = activeArea(state)
  const wallKeys = new Set(state.walls.map((p) => pointKey(p, width)))
  const foodKeys = new Set(state.food.map((p) => pointKey(p, width)))

  const definitelyBlocked = new Set<number>(wallKeys)
  for (const snake of state.snakes) {
    if (snake.death) continue
    // Under simultaneous movement, a living snake's current head becomes body[1] next turn,
    // so every segment except the tail is guaranteed occupied regardless of food.
    for (const part of snake.body.slice(0, -1)) definitelyBlocked.add(pointKey(part, width))
  }

  // Conservatively keep a living snake's tail blocked if it could eat food this turn.
  const mayEat = new Set<number>()
  for (const [seat, snake] of state.snakes.entries()) {
    if (snake.death) continue
    const head = snake.body[0]!
    if (nonReversingDirections(snake.direction).some((d) => foodKeys.has(pointKey(movePoint(head, d), width)))) {
      mayEat.add(seat)
    }
  }

  const safeMovesBySeat = new Map<number, { direction: Direction; nextHead: Point }[]>()
  const reachableBySeat = new Map<number, Set<number>>()

  for (const [seat, snake] of state.snakes.entries()) {
    if (snake.death) continue
    const head = snake.body[0]!
    const moves: { direction: Direction; nextHead: Point }[] = []
    const reachable = new Set<number>()

    for (const direction of nonReversingDirections(snake.direction)) {
      const nextHead = movePoint(head, direction)
      if (!inside(area, nextHead)) continue
      const key = pointKey(nextHead, width)
      if (definitelyBlocked.has(key)) continue

      // Check whether this square lands on another living snake's tail that could stay put.
      let blockedByGrowingTail = false
      for (const [otherSeat, other] of state.snakes.entries()) {
        if (otherSeat === seat || other.death || !mayEat.has(otherSeat)) continue
        const tail = other.body.at(-1)
        if (tail && pointKey(tail, width) === key) {
          blockedByGrowingTail = true
          break
        }
      }
      if (blockedByGrowingTail) continue

      moves.push({ direction, nextHead })
      reachable.add(key)
    }

    safeMovesBySeat.set(seat, moves)
    reachableBySeat.set(seat, reachable)
  }

  return { safeMovesBySeat, reachableBySeat }
}

function classifyMoveTowardTarget(
  state: State,
  attackerSeat: number,
  targetSeat: number,
  nextHead: Point,
  targetReachable: Set<number>,
): OpportunityKind | null {
  const targetHead = state.snakes[targetSeat]!.body[0]!
  const attackerHead = state.snakes[attackerSeat]!.body[0]!
  const nextKey = pointKey(nextHead, state.width)

  // Head contest: attacker moves into a tile the target can simultaneously reach with its head.
  if (targetReachable.has(nextKey)) return 'head_contest'

  // Close pressure: non-contest move stepping strictly inward from distance 3 to distance 2.
  if (manhattan(attackerHead, targetHead) === 3 && manhattan(nextHead, targetHead) === 2) {
    return 'close_pressure'
  }
  return null
}

const stratumKeyString = (s: StratumKey) => `${s.kind}|${s.lengthRelation}|${s.phase}`

interface PairAccumulator {
  attackerSeat: number
  targetSeat: number
  attackerUserId: number
  targetUserId: number
  opportunities: number
  hostileMoves: number
  headContestOpportunities: number
  headContestMoves: number
  closePressureOpportunities: number
  closePressureMoves: number
  episodes: number
  lastOpportunityTurn: number | null
  kills: number
  strata: Map<string, DirectedStratumCounts>
}

/**
 * Extracts deterministic descriptive features for a single validated Snake Royale replay.
 * Uses pre-turn state `states[t]` aligned with `replay.actions[t]` and kill outcomes from `states[t + 1]`.
 */
export function extractSnakeRoyaleFeatures(
  match: SeasonMatch,
  replay: Replay<Direction>,
  states: readonly State[],
  roundEntrants?: ReadonlyMap<number, SeasonRoundEntrant>,
): MatchFeatures {
  if (match.void) throw new Error(`Cannot extract features from void match ${match.id}`)
  if (states.length !== replay.actions.length + 1) {
    throw new Error(`State count mismatch for match ${match.id}: expected ${replay.actions.length + 1}, got ${states.length}`)
  }

  const startState = states[0]!
  const finalState = states.at(-1)!
  const seatCount = match.players.length
  const userBySeat = match.players.map((p) => p.userId)
  const placeBySeat = match.players.map((p) => p.place!)

  const players: MatchPlayerFeatures[] = match.players.map((p) => {
    const snake = finalState.snakes[p.seat]!
    const tiedWith = match.players
      .filter((other) => other.seat !== p.seat && other.place === p.place)
      .map((other) => other.userId)
    const snap = roundEntrants?.get(p.userId)
    return {
      seat: p.seat,
      userId: p.userId,
      place: p.place!,
      tiedWith,
      finalLength: snake.length,
      deathTurn: snake.death?.turn ?? null,
      deathCause: snake.death?.cause ?? null,
      killedByUserId: snake.death?.by === null || snake.death?.by === undefined ? null : userBySeat[snake.death.by]!,
      preRound: snap
        ? {
            version: snap.version,
            mu: snap.mu,
            sigma: snap.sigma,
            points: snap.points,
            placement: snap.placement,
          }
        : null,
    }
  })

  const ties: [number, number][] = []
  for (let i = 0; i < seatCount; i++) {
    for (let j = i + 1; j < seatCount; j++) {
      if (placeBySeat[i] === placeBySeat[j]) {
        const pair: [number, number] = [userBySeat[i]!, userBySeat[j]!]
        ties.push(pair[0] < pair[1] ? pair : [pair[1], pair[0]])
      }
    }
  }

  const topTwoSeats = match.players.filter((p) => p.place! <= 2)
  const strictTopTwo: [number, number] | null =
    topTwoSeats.length === 2
      ? topTwoSeats[0]!.userId < topTwoSeats[1]!.userId
        ? [topTwoSeats[0]!.userId, topTwoSeats[1]!.userId]
        : [topTwoSeats[1]!.userId, topTwoSeats[0]!.userId]
      : null

  // Initialize accumulators for all ordered distinct pairs.
  const accumulators = new Map<string, PairAccumulator>()
  const pairKey = (a: number, t: number) => `${a}:${t}`
  for (let a = 0; a < seatCount; a++) {
    for (let t = 0; t < seatCount; t++) {
      if (a === t) continue
      accumulators.set(pairKey(a, t), {
        attackerSeat: a,
        targetSeat: t,
        attackerUserId: userBySeat[a]!,
        targetUserId: userBySeat[t]!,
        opportunities: 0,
        hostileMoves: 0,
        headContestOpportunities: 0,
        headContestMoves: 0,
        closePressureOpportunities: 0,
        closePressureMoves: 0,
        episodes: 0,
        lastOpportunityTurn: null,
        kills: 0,
        strata: new Map(),
      })
    }
  }

  const kills: KillEvent[] = []

  for (let turn = 0; turn < replay.actions.length; turn++) {
    const preState = states[turn]!
    const postState = states[turn + 1]!
    const actions = replay.actions[turn]!

    // Record deaths caused on this turn (postState has updated deaths).
    for (let seat = 0; seat < seatCount; seat++) {
      if (!preState.snakes[seat]!.death && postState.snakes[seat]!.death) {
        const death = postState.snakes[seat]!.death!
        const bySeat = death.by
        kills.push({
          turn: death.turn,
          victimSeat: seat,
          victimUserId: userBySeat[seat]!,
          cause: death.cause,
          bySeat,
          byUserId: bySeat === null ? null : userBySeat[bySeat]!,
        })
        if (bySeat !== null && bySeat !== seat) {
          accumulators.get(pairKey(bySeat, seat))!.kills++
        }
      }
    }

    const geometry = analyzeTurnGeometry(preState)
    const phase = phaseOf(preState.turn)

    for (let attacker = 0; attacker < seatCount; attacker++) {
      const attackerSnake = preState.snakes[attacker]!
      if (attackerSnake.death) continue
      const chosen = effectiveDirection(attackerSnake.direction, actions[attacker] ?? null)
      if (chosen === null) continue
      const safeMoves = geometry.safeMovesBySeat.get(attacker)!
      if (safeMoves.length < 2) continue

      const chosenNextHead = movePoint(attackerSnake.body[0]!, chosen)
      const chosenIsSafe = safeMoves.some((m) => m.direction === chosen)
      // Skip turns where the attacker chose an immediately lethal/unsafe move so suicides
      // are not miscounted as strategically declining an attack opportunity.
      if (!chosenIsSafe) continue
      // Pre-compute per-target opportunities for this attacker on this turn so we can flag multi-target turns.
      const turnOpps: { target: number; kind: OpportunityKind; choseHostile: boolean }[] = []
      const turnOverall = new Map<number, boolean>()

      for (let target = 0; target < seatCount; target++) {
        if (target === attacker || preState.snakes[target]!.death) continue
        const targetReachable = geometry.reachableBySeat.get(target)!

        let headContestCount = 0
        let closePressureCount = 0
        let neutralCount = 0
        for (const m of safeMoves) {
          const kind = classifyMoveTowardTarget(preState, attacker, target, m.nextHead, targetReachable)
          if (kind === 'head_contest') headContestCount++
          else if (kind === 'close_pressure') closePressureCount++
          else neutralCount++
        }

        // Require at least one truly neutral (non-hostile under BOTH categories) safe move
        // so switching between close_pressure and head_contest is never miscounted as avoidance.
        if (neutralCount === 0 || (headContestCount === 0 && closePressureCount === 0)) continue

        const chosenKind = classifyMoveTowardTarget(preState, attacker, target, chosenNextHead, targetReachable)
        turnOverall.set(target, chosenKind !== null)

        if (headContestCount > 0) {
          turnOpps.push({ target, kind: 'head_contest', choseHostile: chosenKind === 'head_contest' })
        }
        if (closePressureCount > 0) {
          turnOpps.push({ target, kind: 'close_pressure', choseHostile: chosenKind === 'close_pressure' })
        }
      }

      const isMultiTarget = turnOverall.size > 1

      for (const [target, choseAnyHostile] of turnOverall) {
        const acc = accumulators.get(pairKey(attacker, target))!
        acc.opportunities++
        if (choseAnyHostile) acc.hostileMoves++
        if (acc.lastOpportunityTurn === null || turn - acc.lastOpportunityTurn >= EPISODE_GAP_TURNS) {
          acc.episodes++
        }
        acc.lastOpportunityTurn = turn
      }

      for (const opp of turnOpps) {
        const acc = accumulators.get(pairKey(attacker, opp.target))!
        if (opp.kind === 'head_contest') {
          acc.headContestOpportunities++
          if (opp.choseHostile) acc.headContestMoves++
        } else {
          acc.closePressureOpportunities++
          if (opp.choseHostile) acc.closePressureMoves++
        }

        const rel = lengthRelation(attackerSnake.length, preState.snakes[opp.target]!.length)
        const sKey = stratumKeyString({ kind: opp.kind, lengthRelation: rel, phase })
        let stratum = acc.strata.get(sKey)
        if (!stratum) {
          stratum = {
            kind: opp.kind,
            lengthRelation: rel,
            phase,
            opportunities: 0,
            hostileMoves: 0,
            multiTargetOpportunities: 0,
          }
          acc.strata.set(sKey, stratum)
        }
        stratum.opportunities++
        if (opp.choseHostile) stratum.hostileMoves++
        if (isMultiTarget) stratum.multiTargetOpportunities++
      }
    }
  }

  const directedPairs: DirectedPairMatchFeatures[] = [...accumulators.values()].map((acc) => ({
    attackerSeat: acc.attackerSeat,
    targetSeat: acc.targetSeat,
    attackerUserId: acc.attackerUserId,
    targetUserId: acc.targetUserId,
    opportunities: acc.opportunities,
    hostileMoves: acc.hostileMoves,
    headContestOpportunities: acc.headContestOpportunities,
    headContestMoves: acc.headContestMoves,
    closePressureOpportunities: acc.closePressureOpportunities,
    closePressureMoves: acc.closePressureMoves,
    episodes: acc.episodes,
    kills: acc.kills,
    strata: [...acc.strata.values()].sort((a, b) =>
      `${a.kind}|${a.lengthRelation}|${a.phase}`.localeCompare(`${b.kind}|${b.lengthRelation}|${b.phase}`),
    ),
  }))

  return {
    matchId: match.id,
    roundId: match.roundId,
    map: startState.map,
    width: startState.width,
    height: startState.height,
    turns: replay.actions.length,
    players,
    ties,
    strictTopTwo,
    kills,
    directedPairs,
  }
}
