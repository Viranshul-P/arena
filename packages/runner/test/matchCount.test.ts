import { expect, test } from 'vitest'
import { matchCount } from '../src/matchCount.ts'

test('counts completed matches and reports any voids separately', () => {
  expect(matchCount(1, 0)).toBe('1 match')
  expect(matchCount(5, 0)).toBe('5 matches')
  expect(matchCount(1, 2)).toBe('1 match (2 void)')
  expect(matchCount(0, 1)).toBe('0 matches (1 void)')
})
