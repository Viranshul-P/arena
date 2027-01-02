/**
 * A ranked round in three steps, so that the step running strangers' code holds no secrets:
 *   plan    asks the site for the round and the code of every entrant   (needs the token)
 *   play    runs the matches                                            (no token, no network needed)
 *   upload  checks every replay against the rules, rates, and sends it  (needs the token, runs no bot code)
 */
import { availableParallelism } from 'node:os'
import { hashBot, MAX_STRIKES, parseReplay, playReplay, type Replay } from '@arena/engine'
import { planRound, points, rateRound, type MatchResult, type PlannedMatch } from '@arena/rating'
import type { BotSource, Outcome } from '@arena/sandbox'
import { snakeRoyale, type Direction } from '@arena/snake-royale'
import type { Round, RoundResults } from '@arena/api/types'
import { createHost, loadBot } from './index.ts'

/** A bot can put anything into its error, so only the start of it is kept. */
const REASON_LENGTH = 200
const clip = (reason: unknown) => String(reason).slice(0, REASON_LENGTH)

/** Calls the ladder part of the API. The token is added by whoever makes this function. */
export type LadderApi = (path: string, init?: RequestInit) => Promise<Response>

export interface RoundFile {
  round: Round
  /** Code by entrant id. */
  code: Record<number, string>
}

async function call(api: LadderApi, path: string, init?: RequestInit): Promise<Response> {
  const response = await api(path, init)
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
  return response
}

async function openRound(api: LadderApi, key: string): Promise<Round> {
  return (await call(api, '/api/ladder/rounds', { method: 'POST', body: JSON.stringify({ key }) })).json() as Promise<Round>
}

/** Runs tasks a few at a time and keeps their results in order. */
async function pool<T, R>(items: readonly T[], width: number, run: (item: T, index: number, lane: number) => Promise<R>) {
  const results: R[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(width, items.length) }, async (_, lane) => {
      while (next < items.length) {
        const i = next++
        results[i] = await run(items[i]!, i, lane)
      }
    }),
  )
  return results
}

/** The returned round can have another key: an unfinished earlier round always comes first. */
export async function planLadder(api: LadderApi, key: string): Promise<RoundFile> {
  const round = await openRound(api, key)
  const code: RoundFile['code'] = {}
  await pool(round.entrants, 6, async (e) => {
    code[e.id] = e.house ? loadBot(e.house).code : await (await call(api, `/api/ladder/code/${e.version}`)).text()
    if (!e.house && (await hashBot(code[e.id]!)) !== e.hash) throw new Error(`The stored code of ${e.name} is damaged`)
  })
  return { round, code }
}

const planOf = (round: Round): PlannedMatch[] =>
  planRound(round.key, round.entrants.map((e) => ({ ...e, house: e.house !== null })), snakeRoyale.players)

export async function playLadder({ round, code }: RoundFile): Promise<Outcome[]> {
  const matches = planOf(round)
  const names = new Map(round.entrants.map((e) => [e.id, e.name]))
  const width = Math.max(1, availableParallelism() - 2)
  const hosts = Array.from({ length: Math.min(width, matches.length) }, () => createHost())
  try {
    return await pool(matches, width, async ({ seed, seats }, _, lane) => {
      const bots = seats.map((id): BotSource => ({ name: names.get(id)!, code: code[id]! }))
      const outcome = await hosts[lane]!.run({ game: snakeRoyale.id, seed, bots })
      // Logs are for practice and are never kept. Strike reasons go to the site, which shows them to the owner only.
      if (outcome.status !== 'done') return outcome
      const strikes = outcome.report.strikes.map((s) => ({ ...s, reason: clip(s.reason) }))
      return { ...outcome, report: { ...outcome.report, strikes, logs: [] } }
    })
  } finally {
    for (const host of hosts) host.close()
  }
}

/**
 * Trusts nothing in the outcomes. The plan is worked out again from the site's own round, and every replay
 * must follow the rules, use the planned seed and its map, and name the planned bots.
 */
export async function settle(round: Round, outcomes: Outcome[]): Promise<{ results: RoundResults; replays: Map<number, string> }> {
  const plan = planOf(round)
  if (!Array.isArray(outcomes) || outcomes.length !== plan.length) throw new Error(`Expected ${plan.length} matches`)
  const entrants = new Map(round.entrants.map((e) => [e.id, e]))
  const hashes = new Map(
    await Promise.all(round.entrants.map(async (e) => [e.id, e.house ? await hashBot(loadBot(e.house).code) : e.hash] as const)),
  )
  const matches: RoundResults['matches'] = []
  const players: RoundResults['players'] = []
  const replays = new Map<number, string>()
  const strikes: RoundResults['strikes'] = []

  const rated = plan.map(({ seed, seats }, index): MatchResult => {
    const id = round.id * 100_000 + index
    const outcome = outcomes[index]!
    let places: number[] | null = null
    let culprit: number | null = null
    if (outcome.status === 'done') {
      const replay = parseReplay(JSON.stringify(outcome.report.replay), snakeRoyale) as Replay<Direction>
      const states = playReplay(snakeRoyale, replay)
      const honest =
        replay.seed === seed &&
        // A replay names its own map, so it could name one that suits a bot. The seed decides, not the file.
        replay.setup === snakeRoyale.setup!(seed) &&
        seats.every((user, seat) => {
          const bot = replay.bots[seat]!
          return bot.name === entrants.get(user)!.name && bot.hash === hashes.get(user)
        })
      if (!honest) throw new Error(`Match ${id} is not the match that was planned`)
      // The result is taken from the replayed game, not from the file.
      const result = snakeRoyale.result(states.at(-1)!)
      if (!result || states.slice(0, -1).some((s) => snakeRoyale.result(s))) throw new Error(`Match ${id} has the wrong length`)
      places = result.places
      matches.push({ id, turns: replay.actions.length, void_reason: null })
      replays.set(id, JSON.stringify(replay))
      // These cannot be checked against the replay, so they are only ever shown, never used to rate.
      const counted = seats.map(() => 0)
      for (const s of Array.isArray(outcome.report.strikes) ? outcome.report.strikes : []) {
        const seat = s?.player
        if (!Number.isInteger(seat) || seats[seat] === undefined || !Number.isInteger(s.turn) || s.turn < 0 || s.turn >= replay.actions.length) continue
        if (++counted[seat]! > MAX_STRIKES) continue
        strikes.push({ match: id, user: seats[seat]!, turn: s.turn, reason: clip(s.reason), disqualified: s.disqualified === true })
      }
    } else {
      culprit = seats[outcome.player ?? -1] === undefined ? null : outcome.player
      matches.push({ id, turns: 0, void_reason: String(outcome.reason).slice(0, 200) })
    }
    const strength = seats.map((user) => points(entrants.get(user)!))
    const total = strength.reduce((a, b) => a + b, 0)
    seats.forEach((user, seat) =>
      players.push({ match: id, seat, user, place: places?.[seat] ?? null, rivals: total - strength[seat]! }),
    )
    return { seats, places, culprit }
  })

  const table = rateRound(round.entrants.map((e) => ({ ...e, house: e.house !== null })), rated)
  const ratings = round.entrants
    .filter((e) => table.get(e.id)!.played > 0)
    .map((e) => ({ user: e.id, version: e.version, ...table.get(e.id)!, points: points(table.get(e.id)!) }))
  const digest = await hashBot(JSON.stringify([matches, players, [...replays.values()]]))
  return { results: { digest, matches, players, ratings, strikes }, replays }
}

export async function uploadLadder(api: LadderApi, key: string, outcomes: Outcome[]): Promise<{ applied: boolean; matches: number }> {
  const round = await openRound(api, key)
  if (round.key !== key) throw new Error(`Round ${round.key} has to be finished first`)
  const { results, replays } = await settle(round, outcomes)
  // A finished round already has its replays, and they never change.
  if (!round.done) {
    await pool([...replays], 6, ([id, body]) => call(api, `/api/ladder/matches/${id}`, { method: 'PUT', body }))
  }
  const response = await call(api, `/api/ladder/rounds/${round.id}/results`, { method: 'POST', body: JSON.stringify(results) })
  return { ...((await response.json()) as { applied: boolean }), matches: results.matches.length }
}

/** All three steps in one process, for a machine you control. Finishes any interrupted round first. */
export async function runLadder(api: LadderApi, key: string, log: (text: string) => void): Promise<void> {
  for (;;) {
    const file = await planLadder(api, key)
    const { key: current, entrants } = file.round
    log(`Round ${current}: ${entrants.length} bots`)
    const outcomes = await playLadder(file)
    const { applied, matches } = await uploadLadder(api, current, outcomes)
    log(applied ? `Played ${matches} matches and updated the leaderboard` : `Played ${matches} matches again, got the same results, changed nothing`)
    if (current === key) return
  }
}
