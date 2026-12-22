import { expect, test } from 'vitest'
import { MATCHES, NEW_RATING, PLACEMENT_MATCHES, planRound, points, rateRound, reopen, type Entrant } from '../src/index.ts'

const entrant = (id: number, patch: Partial<Entrant> = {}): Entrant => ({
  id,
  mu: 15 + id / 2,
  sigma: 2,
  placement: false,
  house: false,
  ...patch,
})
const crowd = Array.from({ length: 60 }, (_, i) => entrant(i + 1))

test('a round plan depends only on its key and entrants', () => {
  expect(planRound('a', crowd)).toEqual(planRound('a', [...crowd].reverse()))
  expect(planRound('a', crowd)).not.toEqual(planRound('b', crowd))
})

test('everyone gets their matches, new versions get more, and nobody meets themselves', () => {
  const plan = planRound('a', [entrant(99, { placement: true }), ...crowd])
  const played = (id: number) => plan.filter((m) => m.seats.includes(id)).length
  for (const { id } of crowd) expect(played(id)).toBeGreaterThanOrEqual(MATCHES)
  expect(played(99)).toBeGreaterThanOrEqual(PLACEMENT_MATCHES)
  for (const { seats } of plan) expect(new Set(seats).size).toBe(4)
})

test('most rivals are close in rating, and some are not', () => {
  const near = planRound('a', crowd).flatMap(({ seats }) => {
    // The anchor is not recorded, so compare each seat with the middle of its match.
    const middle = [...seats].sort((a, b) => a - b)[1]!
    return seats.map((id) => Math.abs(id - middle) <= 12)
  })
  const share = near.filter(Boolean).length / near.length
  expect(share).toBeGreaterThan(0.75)
  expect(share).toBeLessThan(0.98)
})

test('house bots fill seats for a lone player', () => {
  const house = [1, 2, 3].map((id) => entrant(id, { house: true }))
  const plan = planRound('a', [...house, entrant(9, { placement: true })])
  expect(plan).toHaveLength(PLACEMENT_MATCHES)
  expect(plan.every((m) => m.seats.includes(9))).toBe(true)
  expect(planRound('a', house)).toEqual([])
})

test('one lucky win cannot top the board, steady wins can', () => {
  const field = [entrant(1, NEW_RATING), ...[2, 3, 4].map((id) => entrant(id, { mu: 25, sigma: 1.5 }))]
  const win = { seats: [1, 2, 3, 4], places: [1, 2, 3, 4] }
  const once = rateRound(field, [win])
  expect(points(once.get(1)!)).toBeLessThan(points(once.get(2)!))
  const often = rateRound(field, Array(20).fill(win))
  expect(points(often.get(1)!)).toBeGreaterThan(points(often.get(2)!))
  expect(often.get(1)).toMatchObject({ played: 20, wins: 20 })
})

test('stalling a match costs only the bot that did it', () => {
  const field = [1, 2, 3, 4].map((id) => entrant(id))
  const after = rateRound(field, [{ seats: [1, 2, 3, 4], places: null, culprit: 2 }])
  expect(after.get(3)!.mu).toBeLessThan(field[2]!.mu)
  expect(after.get(3)!.played).toBe(1)
  for (const id of [1, 2, 4]) expect(after.get(id)).toEqual({ mu: field[id - 1]!.mu, sigma: 2, played: 0, wins: 0 })
  expect(rateRound(field, [{ seats: [1, 2, 3, 4], places: null }]).get(1)!.played).toBe(0)
})

test('a new version keeps its skill estimate but becomes a little uncertain again', () => {
  expect(reopen({ mu: 30, sigma: 1.5 })).toEqual({ mu: 30, sigma: 2.5 })
  expect(reopen(NEW_RATING)).toEqual(NEW_RATING)
})
