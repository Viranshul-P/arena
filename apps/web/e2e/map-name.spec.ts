import { expect, test } from '@playwright/test'

test('shows the map on the play page and hides it on the landing page', async ({ page }) => {
  await page.route('**/api/me', (route) => route.fulfill({ json: { user: null, github: false, dev: true, submissionsLeft: 5, current: null } }))
  await page.goto('/play')
  await expect(page.getByRole('slider', { name: 'Turn' })).toBeVisible()
  await expect(page.locator('.map-name')).toHaveText(/^Map: [A-Z]/)
  await page.goto('/')
  await expect(page.locator('canvas.board')).toBeVisible()
  await expect(page.locator('.map-name')).toHaveCount(0)
})
