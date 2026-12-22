import { createRng, hashState, randInt, shuffle } from '@arena/engine'
import { rate } from 'openskill'

/** openskill's belief about a bot: mu is the guess, sigma is how unsure it is. */
export interface Rating {
  mu: number
  sigma: number
}

export const NEW_RATING: Rating = { mu: 25, sigma: 8.3333 }
/** Matches each bot is guaranteed in a round. It can play more as someone else's opponent. */
export const MATCHES = 6
export const PLACEMENT_MATCHES = 12
/**
 * Doubt added when a bot's code changes. In simulation this costs a settled bot about 300 points and it earns
 * them back within a few rounds. Much more than that would punish people for improving their bot.
 */
const NEW_VERSION_DOUBT = 2
const CLOSE_RIVALS = 6

/** What the site shows: mu - 3 sigma, times 100. A lucky win barely moves it, because sigma is still large. */
export const points = ({ mu, sigma }: Rating) => Math.round((mu - 3 * sigma) * 100)

export const reopen = ({ mu, sigma }: Rating): Rating => ({
  mu,
  sigma: Math.min(NEW_RATING.sigma, Math.hypot(sigma, NEW_VERSION_DOUBT)),
})

export interface Entrant extends Rating {
  id: number
  /** New bot or new version, so it plays more matches. */
  placement: boolean
  /** House bots fill seats and never need matches of their own. */
  house: boolean
}

export interface PlannedMatch {
  seed: number
  /** Entrant ids by seat. */
  seats: number[]
}

/** Picks every match of a round. The same round key and entrants always give the same list. */
export function planRound(key: string, entrants: readonly Entrant[], seatCount = 4): PlannedMatch[] {
  if (entrants.length < seatCount) return []
  const rng = createRng(parseInt(hashState(key).slice(0, 8), 16))
  const pool = shuffle(rng, [...entrants].sort((a, b) => a.id - b.id))
  const needs = new Map(pool.map((e) => [e.id, e.house ? 0 : e.placement ? PLACEMENT_MATCHES : MATCHES]))
  const matches: PlannedMatch[] = []
  for (;;) {
    const anchor = pool.reduce((a, b) => (needs.get(b.id)! > needs.get(a.id)! ? b : a))
    if (needs.get(anchor.id)! <= 0) return matches
    const seated = [anchor]
    while (seated.length < seatCount) {
      let rivals = pool.filter((e) => !seated.includes(e))
      // One rival in five can be anyone. The rest are close in rating.
      if (randInt(rng, 5) > 0) {
        const gap = (e: Entrant) => Math.abs(e.mu - anchor.mu)
        rivals = rivals.sort((a, b) => gap(a) - gap(b)).slice(0, CLOSE_RIVALS)
        const waiting = rivals.filter((e) => needs.get(e.id)! > 0)
        if (waiting.length > 0) rivals = waiting
      }
      seated.push(rivals[randInt(rng, rivals.length)]!)
    }
    for (const { id } of seated) needs.set(id, needs.get(id)! - 1)
    matches.push({ seed: randInt(rng, 2 ** 32), seats: shuffle(rng, seated.map((e) => e.id)) })
  }
}

/** places is null when the match was void. culprit is then the seat that broke it, if known. */
export interface MatchResult {
  seats: number[]
  places: number[] | null
  culprit?: number | null
}
export interface Standing extends Rating {
  played: number
  wins: number
}

const round = (n: number) => Math.round(n * 1e4) / 1e4

/** Applies results strictly in list order, so the same list always ends in the same ratings. */
export function rateRound(entrants: readonly Entrant[], results: readonly MatchResult[]): Map<number, Standing> {
  const table = new Map(entrants.map(({ id, mu, sigma }) => [id, { mu, sigma, played: 0, wins: 0 } as Standing]))
  for (const { seats, places, culprit = null } of results) {
    if (!places && culprit === null) continue
    // Breaking a match counts as losing it, or a losing bot could stall on purpose. Nobody else is affected.
    const rank = places ?? seats.map((_, seat) => (seat === culprit ? 2 : 1))
    const before = seats.map((id) => table.get(id)!)
    const after = rate(before.map(({ mu, sigma }) => [{ mu, sigma }]), { rank })
    seats.forEach((id, seat) => {
      if (!places && seat !== culprit) return
      const { mu, sigma } = after[seat]![0]!
      const { played, wins } = before[seat]!
      const won = places !== null && rank[seat] === 1
      table.set(id, { mu: round(mu), sigma: round(sigma), played: played + 1, wins: wins + (won ? 1 : 0) })
    })
  }
  return table
}
