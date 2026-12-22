import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadBot } from '@arena/runner'
import { houseBots } from '@arena/snake-royale'
import { expect, test, type Page } from '@playwright/test'

const cli = fileURLToPath(new URL('../../../packages/runner/src/ladder-cli.ts', import.meta.url))
const tsx = join(dirname(createRequire(cli).resolve('tsx/package.json')), 'dist/cli.mjs')

/** The three steps as separate programs, like a real nightly round. Only two of them get the token. */
function playRound(round: string): string {
  const cwd = mkdtempSync(join(tmpdir(), 'arena-round-'))
  const step = (name: string, token?: string) =>
    execFileSync(process.execPath, [tsx, cli, name, '--url', 'http://localhost:4173', '--round', round], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, ARENA_LADDER_TOKEN: token },
    })
  step('plan', 'local-only')
  expect(() => step('play', 'local-only')).toThrow(/Do not give the play step a token/)
  expect(existsSync(join(cwd, 'results.json'))).toBe(false)
  step('play')
  return step('upload', 'local-only')
}

async function signIn(page: Page, name: string) {
  await page.getByLabel(/Local sign-in/).fill(name)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.locator('.account')).toHaveText(name)
}

test('sign in, submit, play a ranked round, share it', async ({ page, browser }, info) => {
  test.setTimeout(120_000)
  await page.goto('/leaderboard')
  await expect(page.getByText('No ranked round has been played yet.')).toBeVisible()

  // A bot that cannot play is refused before it reaches the server.
  await page.addInitScript((code) => {
    if (!localStorage.getItem('arena.code')) localStorage.setItem('arena.code', JSON.stringify(code))
  }, 'function act() { return 5 }')
  await page.goto('/play')
  await page.getByRole('button', { name: 'Submit to ladder' }).click()
  await signIn(page, 'tara')
  await page.getByRole('button', { name: 'Submit to ladder' }).click()
  await expect(page.getByText('Not submitted')).toBeVisible()

  await page.evaluate((code) => localStorage.setItem('arena.code', JSON.stringify(code)), loadBot('flood').code)
  await page.reload()
  await page.getByRole('button', { name: 'Submit to ladder' }).click()
  await expect(page.getByText('Submitted! It plays in the next ranked round. 4 submissions left today.')).toBeVisible()

  expect(playRound('e2e')).toContain('"applied":true')
  expect(playRound('e2e')).toContain('"applied":false')

  await page.goto('/leaderboard')
  await expect(page.locator('.ladder li')).toHaveCount(houseBots.length + 1)
  await expect(page.locator('.ladder .me')).toContainText('tara')
  await expect(page.getByText('house bot')).toHaveCount(houseBots.length)

  await page.locator('.account').click()
  await expect(page.getByRole('slider', { name: 'Turn' })).toBeVisible()
  await expect(page.getByText('Points over time')).toBeVisible()
  const [card] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Get rank card' }).click()])
  const file = info.outputPath('card.png')
  await card.saveAs(file)
  const png = readFileSync(file)
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])

  // Someone without an account opens the replay link, then joins a league by invite.
  await page.getByRole('link', { name: 'Watch' }).first().click()
  await expect(page).toHaveURL(/\/match\/\d+$/)
  const friend = await (await browser.newContext({ baseURL: 'http://localhost:4173' })).newPage()
  await friend.goto(page.url())
  await expect(friend.getByRole('slider', { name: 'Turn' })).toBeVisible()

  await page.goto('/leagues')
  await page.getByLabel('Name of a new league').fill('Hostel 4')
  await page.getByRole('button', { name: 'Start league' }).click()
  await expect(page.getByRole('button', { name: 'Invite friends' })).toBeVisible()
  await friend.goto(page.url())
  await friend.getByRole('link', { name: 'Sign in to join' }).click()
  await signIn(friend, 'ravi')
  await friend.getByRole('button', { name: 'Join league' }).click()
  await expect(friend.locator('.ladder li')).toHaveCount(2)

  for (const path of ['/leaderboard', '/u/tara', new URL(page.url()).pathname]) {
    await page.setViewportSize({ width: 360, height: 740 })
    await page.goto(path)
    await expect(page.locator('.ladder li, .graph').first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0)
  }
})

test("a challenge link puts a snake on a friend's board, without accounts", async ({ page, browser }) => {
  const code = `${loadBot('greedy').code}\n// नमस्ते`
  await page.addInitScript((c) => {
    localStorage.setItem('arena.code', JSON.stringify(c))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => Object.assign(window, { copied: t }) } })
  }, code)
  await page.goto('/play')
  await page.getByRole('button', { name: 'Get challenge link' }).click()
  await expect(page.getByText('Link copied.')).toBeVisible()
  const link = await page.evaluate(() => (window as unknown as { copied: string }).copied)

  const friend = await (await browser.newContext()).newPage()
  await friend.goto(link)
  await expect(friend.locator('.challenger')).toContainText('A friend sent you this challenge')
  await expect(friend.locator('.snakes')).toContainText('A friend')
  const [saved] = await Promise.all([friend.waitForEvent('download'), friend.getByRole('button', { name: 'Save replay' }).click()])
  const replay = JSON.parse(readFileSync(await saved.path(), 'utf8'))
  expect(replay.bots[1].name).toBe('A friend')

  await friend.goto('/')
  await friend.goto(link.slice(0, -40))
  await expect(friend.getByText('This challenge link is broken')).toBeVisible()
})

test('a failed GitHub sign-in is explained', async ({ page }) => {
  await page.goto('/play?signin=failed')
  await expect(page.getByRole('slider', { name: 'Turn' })).toBeVisible()
  await expect(page.getByText('GitHub sign-in did not finish')).toBeVisible()
})

test('practice works when the server is down', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort())
  await page.goto('/play')
  await expect(page.getByRole('slider', { name: 'Turn' })).toBeVisible()
  await page.getByRole('button', { name: 'Submit to ladder' }).click()
  await expect(page.getByText('Could not reach the server')).toBeVisible()
})
