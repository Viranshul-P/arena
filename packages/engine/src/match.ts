import type { AnyGame, Game, Result } from './game.ts'
import { hashState } from './hash.ts'

export const MAX_STRIKES = 3
/** No game may run longer than this, so a buggy plugin or a hostile replay file cannot hang the player. */
export const MAX_TURNS = 5000
export const MAX_SETUP = 100

export type BotReply = ({ action: unknown } | { error: string }) & { logs?: string[]; ticks?: number }

export interface Bot {
  name: string
  hash: string
  /** Receives the observation as JSON. Must never throw. */
  act(observation: string): BotReply
}

export interface Replay<Action = unknown> {
  format: 1
  game: string
  version: string
  seed: number
  /** What the game's setup() chose. Its meaning belongs to the game. */
  setup?: string
  bots: { name: string; hash: string }[]
  /** actions[turn][player]. Null means out of the match, or disqualified on this turn. */
  actions: (Action | null)[][]
  /** hashes[0] is the starting state, hashes[n] is the state after turn n. */
  hashes: string[]
  result: Result
}

export interface Strike {
  turn: number
  player: number
  reason: string
  disqualified: boolean
}

export interface MatchReport<Action = unknown> {
  replay: Replay<Action>
  strikes: Strike[]
  ticks: { turn: number; player: number; used: number }[]
  logs: { turn: number; player: number; text: string }[]
}

export function runMatch<S, A, O>(game: Game<S, A, O>, seed: number, bots: Bot[]): MatchReport<A> {
  if (bots.length !== game.players) throw new Error(`${game.id} needs ${game.players} bots, got ${bots.length}`)
  const setup = game.setup?.(seed)
  let state = game.init(seed, setup)
  let result = game.result(state)
  const actions: (A | null)[][] = []
  const hashes = [hashState(state)]
  const strikes: Strike[] = []
  const logs: MatchReport['logs'] = []
  const ticks: MatchReport['ticks'] = []
  const strikeCount = bots.map(() => 0)

  while (!result) {
    const turn = actions.length
    if (turn >= MAX_TURNS) throw new Error(`${game.id} did not finish within ${MAX_TURNS} turns`)
    const current = state
    const chosen = bots.map((bot, player): A | null => {
      const observation = game.observe(current, player)
      if (observation === null) return null
      const reply = bot.act(JSON.stringify(observation))
      if (reply.ticks !== undefined) ticks.push({ turn, player, used: reply.ticks })
      for (const text of reply.logs ?? []) logs.push({ turn, player, text })
      const action = 'action' in reply ? game.validate(current, player, reply.action) : null
      if (action !== null) return action

      const disqualified = ++strikeCount[player]! >= MAX_STRIKES
      const reason = 'error' in reply ? reply.error : `act() returned ${show(reply.action)}, which is not a move`
      strikes.push({ turn, player, reason, disqualified })
      return disqualified ? null : game.fallback(current, player)
    })
    state = game.step(state, chosen)
    actions.push(chosen)
    hashes.push(hashState(state))
    result = game.result(state)
  }

  const replay: Replay<A> = {
    format: 1,
    game: game.id,
    version: game.version,
    seed,
    ...(setup !== undefined && { setup }),
    bots: bots.map(({ name, hash }) => ({ name, hash })),
    actions,
    hashes,
    result,
  }
  return { replay, strikes, logs, ticks }
}

function show(value: unknown): string {
  return value === undefined ? 'nothing' : JSON.stringify(value).slice(0, 80)
}

/** Re-runs a replay and returns every state. Throws if it does not reproduce exactly. */
export function playReplay<S, A, O>(game: Game<S, A, O>, replay: Replay<A>): S[] {
  if (replay.game !== game.id || replay.version !== game.version) {
    throw new Error(`This replay needs ${replay.game} ${replay.version}, but this is ${game.id} ${game.version}`)
  }
  if (replay.setup !== undefined && !game.setup) {
    throw new Error(`This replay has a setup value, but ${game.id} does not use one`)
  }
  let state = game.init(replay.seed, replay.setup)
  const states = [state]
  const check = (turn: number) => {
    if (hashState(state) !== replay.hashes[turn]) throw new Error(`Replay does not match the game at turn ${turn}`)
  }
  check(0)
  replay.actions.forEach((actions, i) => {
    // Replays can be uploaded by anyone, so actions are checked like a bot's.
    state = game.step(
      state,
      actions.map((a, player) => (a === null ? null : game.validate(state, player, a))),
    )
    states.push(state)
    check(i + 1)
  })
  if (JSON.stringify(game.result(state)) !== JSON.stringify(replay.result)) {
    throw new Error('Replay result does not match the game')
  }
  return states
}

/** Checks the shape of an untrusted replay file. playReplay then checks that its contents are true. */
export function parseReplay(text: string, game: AnyGame): Replay {
  const bad = new Error('This file is not an Arena replay')
  let r: Partial<Replay> | null
  try {
    r = JSON.parse(text) as Partial<Replay> | null
  } catch {
    throw bad
  }
  const ok =
    r !== null &&
    typeof r === 'object' &&
    r.format === 1 &&
    typeof r.game === 'string' &&
    typeof r.version === 'string' &&
    Number.isSafeInteger(r.seed) &&
    (r.setup === undefined || (typeof r.setup === 'string' && r.setup.length <= MAX_SETUP)) &&
    Array.isArray(r.bots) &&
    r.bots.length === game.players &&
    r.bots.every((b) => typeof b?.name === 'string' && b.name.length <= 40 && typeof b.hash === 'string') &&
    Array.isArray(r.actions) &&
    r.actions.length <= MAX_TURNS &&
    r.actions.every((a) => Array.isArray(a) && a.length === game.players) &&
    Array.isArray(r.hashes) &&
    r.hashes.length === r.actions.length + 1 &&
    typeof r.result === 'object'
  if (!ok) throw bad
  return r as Replay
}
