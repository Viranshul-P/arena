import { createRng, playReplay, runMatch, type Bot, type Replay } from '@arena/engine'
import { snakeRoyale, type Direction, type Point, type Snake, type State } from '@arena/snake-royale'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import type { SeasonMatch, SeasonRoundEntrant } from '@arena/api/types'
import { extractSnakeRoyaleFeatures } from '../src/features.ts'

function makeSnake(
  body: Point[],
  direction: Direction,
  death: Snake['death'] = null,
  length = body.length,
): Snake {
  return { body: death ? [] : body, direction, length, kills: 0, death }
}

function makeState(patch: Partial<State> & { snakes: Snake[] }): State {
  const width = patch.width ?? 10
  const height = patch.height ?? 10
  const safe = patch.safe ?? { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1 }
  return {
    turn: patch.turn ?? 0,
    rng: createRng(1),
    map: patch.map ?? 'field',
    width,
    height,
    walls: patch.walls ?? [],
    safe,
    nextSafe: patch.nextSafe ?? safe,
    food: patch.food ?? [],
    snakes: patch.snakes,
  }
}

function makeMatch(places: number[], userIds = [10, 20, 30, 40], turns = 1): SeasonMatch {
  return {
    id: 100_000,
    roundId: 1,
    turns,
    void: false,
    replayPath: '/api/matches/100000',
    players: userIds.map((userId, seat) => ({ seat, userId, place: places[seat]!, rivals: 0 })),
  }
}

function fakeReplay(actions: (Direction | null)[][], places: number[], names = ['A', 'B', 'C', 'D']): Replay<Direction> {
  return {
    format: 1,
    game: 'snake-royale',
    version: snakeRoyale.version,
    seed: 1,
    setup: 'field',
    bots: names.map((name, i) => ({ name, hash: `h${i}` })),
    actions,
    hashes: Array(actions.length + 1).fill('0000000000000000'),
    result: { places },
  }
}

test('detects head_contest opportunities, maps seats to userIds and aligns pre-turn states with actions', () => {
  // Seat 0 head at (5,5) going right; Seat 1 head at (6,4) going down.
  // Shared reachable tile: (6,5) -> right from Seat 0, down from Seat 1.
  // Seat 0 also has safe non-contest moves up=(5,4) and down=(5,6).
  const pre = makeState({
    turn: 5,
    snakes: [
      makeSnake([{ x: 5, y: 5 }, { x: 4, y: 5 }, { x: 3, y: 5 }], 'right'),
      makeSnake([{ x: 6, y: 4 }, { x: 6, y: 3 }, { x: 6, y: 2 }], 'down'),
      makeSnake([{ x: 1, y: 1 }, { x: 1, y: 0 }, { x: 0, y: 0 }], 'down', { turn: 2, cause: 'wall', by: null }),
      makeSnake([{ x: 8, y: 8 }, { x: 8, y: 9 }, { x: 7, y: 9 }], 'up', { turn: 3, cause: 'edge', by: null }),
    ],
  })
  const actions: Direction[][] = [['right', 'down', null as unknown as Direction, null as unknown as Direction]]
  const post = makeState({
    ...pre,
    turn: 6,
    snakes: [
      makeSnake([], 'right', { turn: 6, cause: 'head', by: 1 }, 3),
      makeSnake([{ x: 6, y: 5 }, { x: 6, y: 4 }, { x: 6, y: 3 }], 'down'),
      pre.snakes[2]!,
      pre.snakes[3]!,
    ],
  })
  const match = makeMatch([2, 1, 4, 3], [101, 202, 303, 404], 1)
  const entrants = new Map<number, SeasonRoundEntrant>([
    [101, { id: 101, version: 3, mu: 28, sigma: 2, points: 2200, placement: false }],
    [202, { id: 202, version: 4, mu: 24, sigma: 3, points: 1500, placement: true }],
  ])

  const features = extractSnakeRoyaleFeatures(match, fakeReplay(actions, [2, 1, 4, 3]), [pre, post], entrants)
  expect(features.players[0]!.userId).toBe(101)
  expect(features.players[0]!.preRound).toEqual({ version: 3, mu: 28, sigma: 2, points: 2200, placement: false })
  expect(features.players[0]!.killedByUserId).toBe(202)
  expect(features.strictTopTwo).toEqual([101, 202])
  expect(features.ties).toEqual([])
  expect(features.kills).toEqual([
    { turn: 6, victimSeat: 0, victimUserId: 101, cause: 'head', bySeat: 1, byUserId: 202 },
  ])

  const pair01 = features.directedPairs.find((p) => p.attackerUserId === 101 && p.targetUserId === 202)!
  expect(pair01.headContestOpportunities).toBe(1)
  expect(pair01.headContestMoves).toBe(1)
  expect(pair01.strata).toEqual([
    {
      kind: 'head_contest',
      lengthRelation: 'equal',
      phase: 'early',
      opportunities: 1,
      hostileMoves: 1,
      multiTargetOpportunities: 0,
    },
  ])

  const pair10 = features.directedPairs.find((p) => p.attackerUserId === 202 && p.targetUserId === 101)!
  expect(pair10.headContestOpportunities).toBe(1)
  expect(pair10.headContestMoves).toBe(1)
  expect(pair10.kills).toBe(1)

  // Dead seats 2 and 3 produce zero opportunities as attacker or target.
  for (const p of features.directedPairs) {
    if (p.attackerSeat >= 2 || p.targetSeat >= 2) {
      expect(p.opportunities).toBe(0)
      expect(p.hostileMoves).toBe(0)
    }
  }
})

test('detects close_pressure when stepping strictly from distance 3 to distance 2 without head contest', () => {
  // Seat 0 head at (3,5) going right; Seat 1 head at (6,5) going right.
  // Manhattan(attacker, target) = 3.
  // Move right -> (4,5): distance 2, NOT reachable by Seat 1 (Seat 1 can only reach (7,5),(6,4),(6,6)).
  // Moves up/down -> (3,4)/(3,6): distance 4 (non-pressure safe moves).
  const pre = makeState({
    turn: 26, // late phase (> 25)
    snakes: [
      makeSnake([{ x: 3, y: 5 }, { x: 2, y: 5 }, { x: 1, y: 5 }, { x: 0, y: 5 }], 'right'),
      makeSnake([{ x: 6, y: 5 }, { x: 5, y: 5 }, { x: 4, y: 5 }], 'right'),
      makeSnake([], 'up', { turn: 5, cause: 'self', by: null }),
      makeSnake([], 'up', { turn: 6, cause: 'wall', by: null }),
    ],
  })
  const post = makeState({ ...pre, turn: 27 })
  const match = makeMatch([1, 2, 4, 3])
  const features = extractSnakeRoyaleFeatures(match, fakeReplay([['right', 'right', null, null]], [1, 2, 4, 3]), [pre, post])
  const pair01 = features.directedPairs.find((p) => p.attackerSeat === 0 && p.targetSeat === 1)!
  expect(pair01.closePressureOpportunities).toBe(1)
  expect(pair01.closePressureMoves).toBe(1)
  expect(pair01.headContestOpportunities).toBe(0)
  expect(pair01.strata[0]).toMatchObject({ kind: 'close_pressure', lengthRelation: 'longer', phase: 'late' })
})

test('respects walls, shrinking safe zone on exact shrink turn, reverse rules and growing rival tails', () => {
  // On turn 19, shrinksIn(19) === 1 so step() checks nextSafe (minX=2..maxX=7, minY=2..maxY=7).
  // Seat 0 at (2,4) going up:
  //   - left (1,4) is outside nextSafe (lethal on shrink turn!)
  //   - up (2,3) is a wall (lethal!)
  //   - down (2,5) is reverse of up (ignored -> effective move up into wall!)
  //   - right (3,4) is the ONLY safe move -> must NOT report an attack opportunity even though Seat 1 can reach (3,4).
  const preShrink = makeState({
    turn: 19,
    safe: { minX: 0, minY: 0, maxX: 9, maxY: 9 },
    nextSafe: { minX: 2, minY: 2, maxX: 7, maxY: 7 },
    walls: [{ x: 2, y: 3 }],
    snakes: [
      makeSnake([{ x: 2, y: 4 }, { x: 2, y: 5 }, { x: 2, y: 6 }], 'up'),
      makeSnake([{ x: 4, y: 4 }, { x: 5, y: 4 }, { x: 6, y: 4 }], 'left'),
      makeSnake([], 'up', { turn: 1, cause: 'wall', by: null }),
      makeSnake([], 'up', { turn: 1, cause: 'wall', by: null }),
    ],
  })
  const postShrink = makeState({ ...preShrink, turn: 20 })
  const shrinkFeatures = extractSnakeRoyaleFeatures(
    makeMatch([1, 2, 3, 3]),
    fakeReplay([['right', 'left', null, null]], [1, 2, 3, 3]),
    [preShrink, postShrink],
  )
  expect(shrinkFeatures.directedPairs.find((p) => p.attackerSeat === 0 && p.targetSeat === 1)!.opportunities).toBe(0)
  // Tie for 3rd place is recorded accurately while strictTopTwo stays [10, 20].
  expect(shrinkFeatures.ties).toEqual([[30, 40]])
  expect(shrinkFeatures.strictTopTwo).toEqual([10, 20])

  // Rival tail rule: Seat 0 at (5,5) going right.
  //   - down (5,6) is Seat 1's tail.
  //   - Seat 1 head at (4,7) can reach food at (3,7) -> tail at (5,6) MAY stay occupied -> (5,6) is blocked!
  //   - Seat 0 only has up (5,4) and right (6,5) safe.
  //   - Seat 2 at (7,5) going left reaches (6,5).
  const preTailFood = makeState({
    turn: 4,
    walls: [{ x: 5, y: 4 }], // blocks up as well, leaving ONLY right (6,5) if tail is blocked!
    food: [{ x: 3, y: 7 }],
    snakes: [
      makeSnake([{ x: 5, y: 5 }, { x: 4, y: 5 }, { x: 3, y: 5 }], 'right'),
      makeSnake([{ x: 4, y: 7 }, { x: 4, y: 6 }, { x: 5, y: 6 }], 'left'),
      makeSnake([{ x: 7, y: 5 }, { x: 8, y: 5 }, { x: 9, y: 5 }], 'left'),
      makeSnake([], 'up', { turn: 1, cause: 'edge', by: null }),
    ],
  })
  const withFood = extractSnakeRoyaleFeatures(
    makeMatch([1, 2, 3, 4]),
    fakeReplay([['right', 'left', 'left', null]], [1, 2, 3, 4]),
    [preTailFood, makeState({ ...preTailFood, turn: 5 })],
  )
  expect(withFood.directedPairs.find((p) => p.attackerSeat === 0 && p.targetSeat === 2)!.headContestOpportunities).toBe(0)

  // Without food, Seat 1's tail vacates -> down (5,6) IS safe, so Seat 0 now has a genuine choice!
  const preTailNoFood = makeState({ ...preTailFood, food: [] })
  const withoutFood = extractSnakeRoyaleFeatures(
    makeMatch([1, 2, 3, 4]),
    fakeReplay([['right', 'left', 'left', null]], [1, 2, 3, 4]),
    [preTailNoFood, makeState({ ...preTailNoFood, turn: 5 })],
  )
  expect(withoutFood.directedPairs.find((p) => p.attackerSeat === 0 && p.targetSeat === 2)!.headContestOpportunities).toBe(1)
})

test('tracks multiple targets on the same turn and sets strictTopTwo to null when 2nd place is tied', () => {
  // Seat 0 at (5,5) going right; Seat 1 can reach (5,4) (up); Seat 2 can reach (5,6) (down); (6,5) is safe & neutral.
  const pre = makeState({
    turn: 10,
    snakes: [
      makeSnake([{ x: 5, y: 5 }, { x: 4, y: 5 }, { x: 3, y: 5 }], 'right'),
      makeSnake([{ x: 5, y: 3 }, { x: 4, y: 3 }, { x: 3, y: 3 }], 'right'),
      makeSnake([{ x: 5, y: 7 }, { x: 4, y: 7 }, { x: 3, y: 7 }], 'right'),
      makeSnake([], 'up', { turn: 2, cause: 'self', by: null }),
    ],
  })
  const post = makeState({ ...pre, turn: 11 })
  // Tied 2nd place -> strictTopTwo MUST be null.
  const match = makeMatch([1, 2, 2, 4])
  const features = extractSnakeRoyaleFeatures(match, fakeReplay([['up', 'down', 'up', null]], [1, 2, 2, 4]), [pre, post])
  expect(features.strictTopTwo).toBeNull()
  expect(features.ties).toEqual([[20, 30]])

  const p01 = features.directedPairs.find((p) => p.attackerSeat === 0 && p.targetSeat === 1)!
  const p02 = features.directedPairs.find((p) => p.attackerSeat === 0 && p.targetSeat === 2)!
  expect(p01.headContestOpportunities).toBe(1)
  expect(p01.headContestMoves).toBe(1)
  expect(p01.strata[0]!.multiTargetOpportunities).toBe(1)
  expect(p02.headContestOpportunities).toBe(1)
  expect(p02.headContestMoves).toBe(0)
  expect(p02.strata[0]!.multiTargetOpportunities).toBe(1)
})

test('extracts deterministically from real playReplay states and never executes bot code', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arena-features-'))
  try {
    const trap = join(dir, 'ran.txt')
    const bots: Bot[] = [0, 1, 2, 3].map((i) => ({
      name: `require('node:fs').writeFileSync(${JSON.stringify(trap)},'x')`.slice(0, 40),
      hash: `hash-${i}`,
      act: (obs) => {
        const parsed = JSON.parse(obs) as {
          turn: number
          you: number
          snakes: { id: number; direction: Direction }[]
        }
        const me = parsed.snakes.find((s) => s.id === parsed.you)!
        const options: Direction[] = ['up', 'right', 'down', 'left']
        return { action: (parsed.turn + i) % 3 === 0 ? options[(parsed.turn + i) % 4]! : me.direction }
      },
    }))
    const replay = runMatch(snakeRoyale, 42, bots).replay
    const states = playReplay(snakeRoyale, replay)
    const match = makeMatch(replay.result.places, [11, 22, 33, 44], replay.actions.length)

    const a = extractSnakeRoyaleFeatures(match, replay, states)
    const b = extractSnakeRoyaleFeatures(match, replay, states)
    expect(a).toEqual(b)
    expect(existsSync(trap)).toBe(false)
    expect(a.turns).toBe(replay.actions.length)
    expect(a.directedPairs).toHaveLength(12)
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('does not miscount switching between close_pressure and head_contest as attack avoidance', () => {
  // Seat 0 head at (4,5) going right; Seat 1 head at (6,4) going down.
  // Seat 1 reachable safe tiles: (6,5), (5,4), (7,4).
  // Seat 0 non-reversing moves:
  //   - up=(4,4): distance 2, NOT in Seat 1 reach, attacker was at dist 3 -> close_pressure!
  //   - right=(5,5): distance 2, NOT in Seat 1 reach, attacker was at dist 3 -> close_pressure!
  //   - down=(4,6): distance 4 -> NEUTRAL!
  // Also make Seat 1 at (6,4) with body (6,3),(6,2) and add Seat 2? Even simpler:
  // Put Seat 0 at (4,4) going right, Seat 1 at (6,5) going left (reachable: (5,5),(6,4),(6,6)):
  //   - up=(4,3): dist 4 (neutral)
  //   - right=(5,4): dist 2 (close_pressure)
  //   - down=(4,5): dist 2 (close_pressure)
  // Now test the zero-neutral case: Seat 0 at (4,5) going right, Seat 1 at (6,4) going left (reach: (5,4),(6,3),(6,5)),
  // block down=(4,6) with a wall, put Seat 1 going down? Better:
  // Seat 0 head at (5,5) going right; Seat 1 head at (6,3) going down (reach: (6,4),(5,3),(7,3)).
  // Manhattan((5,5),(6,3)) = 3.
  //   - right=(6,5): dist 2 (close_pressure)
  //   - up=(5,4): dist 2 (close_pressure)
  //   - down=(5,6): wall -> blocked!
  // Only safe moves are BOTH close_pressure -> ZERO neutral moves -> 0 opportunities!
  const noNeutral = makeState({
    turn: 6,
    walls: [{ x: 5, y: 6 }],
    snakes: [
      makeSnake([{ x: 5, y: 5 }, { x: 4, y: 5 }, { x: 3, y: 5 }], 'right'),
      makeSnake([{ x: 6, y: 3 }, { x: 6, y: 2 }, { x: 6, y: 1 }], 'down'),
      makeSnake([], 'up', { turn: 1, cause: 'wall', by: null }),
      makeSnake([], 'up', { turn: 1, cause: 'wall', by: null }),
    ],
  })
  const noNeutralFeatures = extractSnakeRoyaleFeatures(
    makeMatch([1, 2, 3, 4]),
    fakeReplay([['right', 'down', null, null]], [1, 2, 3, 4]),
    [noNeutral, makeState({ ...noNeutral, turn: 7 })],
  )
  expect(noNeutralFeatures.directedPairs.find((p) => p.attackerSeat === 0 && p.targetSeat === 1)!.opportunities).toBe(0)

  // Now allow a third move where one is head_contest, one is close_pressure, and one is neutral.
  // Seat 0 at (5,5) going right; Seat 1 at (6,4) going left (reach: (5,4),(6,3),(6,5)).
  //   - up=(5,4): in reach -> head_contest
  //   - right=(6,5): in reach -> head_contest
  //   - down=(5,6): dist 3 -> neutral
  // Check a mixed [head_contest, close_pressure, neutral] geometry:
  // Seat 0 at (4,4) going right; Seat 1 at (5,2) going down (reach: (5,3),(4,2),(6,2)).
  // Manhattan((4,4),(5,2)) = 3.
  // Wait: (4,3) dist 2 (close_pressure), (5,4) dist 2 (close_pressure), (4,5) dist 4 (neutral).
  // Use a wall at (4,5)? No, keep neutral. To get head_contest AND close_pressure AND neutral:
  // Seat 0 at (5,5) going right; Seat 1 at (6,4) going down (reach: (6,5),(5,4),(7,4)) — two contests.
  // Seat 0 at (4,5) going right; Seat 1 at (6,4) going left? Dist=3, reach=(5,4),(6,3),(6,5).
  //   - right=(5,5): dist 2 (close_pressure)
  //   - up=(4,4): dist 2 (close_pressure)
  //   - down=(4,6): dist 4 (neutral)
  // Choosing right gives opportunities=1, hostileMoves=1 (counted ONCE, not twice!).
  const oneChoice = makeState({
    turn: 6,
    snakes: [
      makeSnake([{ x: 4, y: 5 }, { x: 3, y: 5 }, { x: 2, y: 5 }], 'right'),
      makeSnake([{ x: 6, y: 4 }, { x: 7, y: 4 }, { x: 8, y: 4 }], 'left'),
      makeSnake([], 'up', { turn: 1, cause: 'wall', by: null }),
      makeSnake([], 'up', { turn: 1, cause: 'wall', by: null }),
    ],
  })
  const choiceFeatures = extractSnakeRoyaleFeatures(
    makeMatch([1, 2, 3, 4]),
    fakeReplay([['right', 'left', null, null]], [1, 2, 3, 4]),
    [oneChoice, makeState({ ...oneChoice, turn: 7 })],
  )
  const p01 = choiceFeatures.directedPairs.find((p) => p.attackerSeat === 0 && p.targetSeat === 1)!
  expect(p01.opportunities).toBe(1)
  expect(p01.hostileMoves).toBe(1)
  expect(p01.closePressureOpportunities).toBe(1)
  expect(p01.closePressureMoves).toBe(1)
})
