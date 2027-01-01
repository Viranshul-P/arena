import { expect, test } from '@playwright/test'

test('latest round links both highlights only on the current season @phone', async ({ page }) => {
  await page.route('**/api/me', (route) => route.fulfill({ json: { user: null, github: false, dev: true, submissionsLeft: 5, current: null } }))
  await page.route('**/api/climbers?*', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/leaderboard', (route) => route.fulfill({ json: { season: null, seasons: [], updatedAt: null, rows: [] } }))
  await page.route('**/api/rounds/latest', (route) => route.fulfill({ json: { round: null } }))
  await page.goto('/leaderboard')
  await expect(page.getByText('No ranked round has been played yet.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Last round' })).toHaveCount(0)

  await page.route('**/api/rounds/latest', (route) => route.fulfill({ json: { round: {
    id: 1, at: 1798761600000, bots: 4, matches: 12,
    upset: { id: 100001, login: 'sample.player', name: 'Sample bot', gap: 300 },
    longest: { id: 100002, turns: 87 },
  } } }))
  const season = { id: 1, game: 'snake-royale', starts_at: 1798761600000, ends_at: 1801353600000 }
  await page.route('**/api/leaderboard', (route) => route.fulfill({ json: {
    season, seasons: [1], updatedAt: 1798761600000, rows: [],
  } }))
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Last round' })).toBeVisible()
  await expect(page.getByText('4 bots played 12 matches.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Sample bot won' })).toHaveAttribute('href', '/match/100001')
  await expect(page.getByRole('link', { name: '87 turns' })).toHaveAttribute('href', '/match/100002')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

  await page.route('**/api/leaderboard?season=1', (route) => route.fulfill({ json: {
    season, seasons: [2, 1], updatedAt: 1798761600000, rows: [],
  } }))
  await page.goto('/leaderboard?season=1')
  await expect(page.getByRole('heading', { name: 'Season 1' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Last round' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: /climbers/i })).toHaveCount(0)
})
