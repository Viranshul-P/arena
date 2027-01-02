import { expect, test } from '@playwright/test'

test('deleting your account asks for your name first and fits on a phone @phone', async ({ page }) => {
  const user = { id: 10, login: 'maya', name: 'maya' }
  await page.route('**/api/me', (route) => route.fulfill({ json: { user, github: false, dev: true, submissionsLeft: 5, current: null } }))
  await page.route('**/api/me/strikes', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/players/maya', (route) =>
    route.fulfill({
      json: {
        login: 'maya',
        name: 'maya',
        kind: 'player',
        season: null,
        versions: 0,
        standing: null,
        history: [],
        matches: [],
        bestWin: null,
      },
    }),
  )
  let deletedBody: unknown = null
  await page.route('**/api/me/delete', async (route) => {
    deletedBody = JSON.parse(route.request().postData() ?? 'null')
    await route.fulfill({ json: { ok: true } })
  })

  await page.goto('/u/maya')
  await page.getByRole('button', { name: 'Delete account' }).click()
  const confirm = page.getByRole('button', { name: 'Delete my account' })
  await expect(confirm).toBeDisabled()
  await page.getByLabel(/Type maya to confirm/).fill('wrong')
  await expect(confirm).toBeDisabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

  await page.getByLabel(/Type maya to confirm/).fill('maya')
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(page).toHaveURL(/\/$/)
  expect(deletedBody).toEqual({ name: 'maya' })
})

test('another player profile has no delete button', async ({ page }) => {
  await page.route('**/api/me', (route) =>
    route.fulfill({ json: { user: { id: 1, login: 'arjun', name: 'arjun' }, github: false, dev: true, submissionsLeft: 5, current: null } }),
  )
  await page.route('**/api/players/maya', (route) =>
    route.fulfill({
      json: {
        login: 'maya',
        name: 'maya',
        kind: 'player',
        season: null,
        versions: 0,
        standing: null,
        history: [],
        matches: [],
        bestWin: null,
      },
    }),
  )
  await page.goto('/u/maya')
  await expect(page.getByRole('heading', { name: 'maya' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Delete account' })).toHaveCount(0)
})
