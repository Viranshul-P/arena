import { readFileSync } from 'node:fs'
import { createHost, loadBot } from '@arena/runner'
import { expect, test, type Page } from '@playwright/test'

/** Opens the practice page with this code already saved, and waits for its first match. */
async function play(page: Page, code?: string, query = '') {
  await page.addInitScript((c) => c && localStorage.setItem('arena.code', JSON.stringify(c)), code)
  await page.goto(`/play${query}`)
  await expect(page.getByRole('slider', { name: 'Turn' })).toBeVisible()
}
async function saveReplay(page: Page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save replay' }).click()])
  return download.path()
}

test('the landing page plays a live match without errors', async ({ page }) => {
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  await page.goto('/')
  await expect(page.getByText(/out on turn/).first()).toBeVisible()
  expect(problems).toEqual([])
})

test('browser and Node give identical hashes @engine', async ({ page }) => {
  // Uses dice, sorting, floats and a few hundred ticks a turn, the likeliest things to drift.
  const code = `${loadBot('flood').code}
const plan = act
act = (o) => {
  let sum = 0
  for (let i = 1; i < 20000; i++) sum += Math.sin(i) * Math.pow(i, 0.3)
  return Math.random() < 0.15 + (Math.floor(sum) % 7) / 100 ? ['up', 'down', 'left', 'right'].sort(() => Math.random() - 0.5)[0] : plan(o)
}`
  await play(page, code, '?vs=flood')
  const host = createHost()
  for (let match = 0; match < 3; match++) {
    const replay = JSON.parse(readFileSync(await saveReplay(page), 'utf8'))
    const node = await host.run({
      game: 'snake-royale',
      seed: replay.seed,
      bots: [{ name: 'You', code }, loadBot('random'), loadBot('random'), loadBot('flood')],
    })
    if (node.status !== 'done') throw new Error(node.reason)
    expect(replay.hashes.length).toBeGreaterThan(10)
    expect(replay).toEqual(node.report.replay)
    const label = await page.getByRole('slider').getAttribute('max')
    expect(Number(label)).toBe(replay.actions.length)
    await page.getByRole('button', { name: 'Run match' }).click()
    await expect(page.getByRole('button', { name: 'Run match' })).toBeEnabled()
  }
  host.close()
})

for (const [name, code, message] of [
  ['infinite loop', 'function act() { while (true); }', /Took too long/],
  ['memory bomb', 'function act() { const a = []; while (true) a.push(new Uint8Array(1e5)) }', /out of memory/],
  ['network call', 'function act() { fetch("https://bot.invalid/leak"); return "up" }', /'fetch' is not defined/],
] as const) {
  test(`a bot with an ${name} is contained`, async ({ page }) => {
    const outside: string[] = []
    page.on('request', (r) => !/^(http:\/\/localhost|blob:|data:)/.test(r.url()) && outside.push(r.url()))
    await play(page, code)
    await expect(page.getByText(message).first()).toBeVisible()
    await expect(page.getByText(/Third strike/)).toBeVisible()
    expect(outside).toEqual([])
  })
}

test('a beginner can follow the TRY THIS comment in the editor', async ({ page }) => {
  await play(page)
  const editor = page.locator('.monaco')
  await editor.getByText('TRY THIS').click()
  for (let line = 0; line < 2; line++) {
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Home')
    for (let i = 0; i < 3; i++) await page.keyboard.press('Delete')
  }
  await page.keyboard.press('Control+Enter')
  await expect(page.locator('.goals .done')).toHaveCount(2)
  // The editor must not flag the starter bot's own code as wrong.
  await expect(editor.locator('.squiggly-error')).toHaveCount(0)
  await page.getByRole('button', { name: 'Run 20' }).click()
  await expect(page.getByText(/Your snake won \d+ of 20 matches/)).toBeVisible()
  await page.reload()
  await expect(editor).toContainText('const food = nearest')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('arena.code')!))).not.toContain('// const food')
})

test('replay files open, and edited ones are refused', async ({ page }) => {
  await page.route('**/api/me', (route) => route.fulfill({ json: { user: null, github: false, dev: true, submissionsLeft: 5, current: null } }))
  await play(page)
  await expect(page.getByText("Your bot's observation", { exact: true })).toBeVisible()
  const file = await saveReplay(page)
  const replay = JSON.parse(readFileSync(file, 'utf8'))
  await page.goto('/replay')
  await page.getByLabel('Open replay file').setInputFiles(file)
  await expect(page.getByRole('slider', { name: 'Turn' })).toBeVisible()
  await expect(page.locator('.observation')).toHaveCount(0)
  // The first seat in an imported replay need not belong to the viewer.
  replay.bots[0].name = 'Another player'
  await page.getByLabel('Open replay file').setInputFiles({
    name: 'another-player.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(replay)),
  })
  await expect(page.locator('.snakes').getByText('Another player', { exact: true })).toBeVisible()
  await expect(page.getByText("Your bot's observation", { exact: true })).toHaveCount(0)
  await expect(page.locator('.observation')).toHaveCount(0)
  replay.result.places.reverse()
  replay.hashes[3] = '0'
  await page
    .getByLabel('Open replay file')
    .setInputFiles({ name: 'edited.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(replay)) })
  await expect(page.getByRole('alert')).toContainText('does not match the game at turn 3')
})

test('every page fits a phone, and code can be edited there @phone', async ({ page }) => {
  for (const path of ['/', '/replay', '/leaderboard', '/leagues', '/signin', '/play']) {
    await page.goto(path)
    await expect(page.getByRole('link', { name: 'Arena' })).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    expect(overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(0)
  }
  const clipped = await page.evaluate(() =>
    [...document.querySelectorAll('.snakes span')].filter((e) => e.getBoundingClientRect().right > innerWidth).length,
  )
  expect(clipped).toBe(0)
  await page.getByLabel('Your bot code').fill('function act() { console.log("hello from my phone"); return "up" }')
  await page.getByRole('button', { name: 'Run match' }).click()
  await expect(page.getByText('hello from my phone').first()).toBeVisible()
})

test('selected opponents survive a reload', async ({ page }) => {
  await play(page)
  const opponent = page.getByLabel('Opponent 1')
  await opponent.selectOption('flood')
  await page.reload()
  await expect(opponent).toHaveValue('flood')
})

test('opponent URL overrides saved preferences', async ({ page }) => {
  await play(page)
  await page.getByLabel('Opponent 3').selectOption('random')
  await page.goto('/play?vs=flood')
  await expect(page.getByLabel('Opponent 3')).toHaveValue('flood')
})

test('invalid saved opponents fall back to defaults', async ({ page }) => {
  await play(page)
  await page.evaluate(() => {
    localStorage.setItem('arena.rivals', JSON.stringify(['removed-bot', 'flood', null]))
  })
  await page.reload()
  await expect(page.getByLabel('Opponent 1')).toHaveValue('random')
  await expect(page.getByLabel('Opponent 2')).toHaveValue('flood')
  await expect(page.getByLabel('Opponent 3')).toHaveValue('greedy')
})

test('ladder status follows code edits and submissions', async ({ page }) => {
  const code = loadBot('flood').code
  const { createHash } = await import('node:crypto')
  const hash = (source: string) => createHash('sha256').update(source).digest('hex')
  let current = hash(code)

  await page.route('**/api/me', (route) => route.fulfill({
    json: {
      user: { id: 1, login: 'tester', name: 'Tester' },
      github: false,
      dev: true,
      submissionsLeft: 5,
      current,
    },
  }))

  await page.route('**/api/submissions', (route) => {
    current = hash(route.request().postDataJSON().code)
    return route.fulfill({ json: { hash: current } })
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await play(page, code)

  const editor = page.getByLabel('Your bot code')
  const same = page.getByText('This version is on the ladder', { exact: true })
  const changed = page.getByText('Changed since you submitted', { exact: true })

  await expect(same).toBeVisible()
  await editor.fill(code + '\n// edited')
  await expect(changed).toBeVisible()
  await editor.fill(code)
  await expect(same).toBeVisible()
  await editor.fill(code + '\n// new version')
  await expect(changed).toBeVisible()
  await page.getByRole('button', { name: 'Submit to ladder' }).click()
  await expect(same).toBeVisible()
})

for (const signedIn of [false, true]) {
  test(`ladder status is hidden without a submission (signed in: ${signedIn})`, async ({ page }) => {
    await page.route('**/api/me', (route) => route.fulfill({
      json: {
        user: signedIn ? { id: 1, login: 'tester', name: 'Tester' } : null,
        github: false,
        dev: true,
        submissionsLeft: 5,
        current: null,
      },
    }))

    await play(page)
    await expect(page.getByText('This version is on the ladder')).toHaveCount(0)
    await expect(page.getByText('Changed since you submitted')).toHaveCount(0)
  })
}

test('code saved before there were named bots becomes the first bot, and survives new ones', async ({ page }) => {
  const old = "function act() { return 'up' } // mine"
  await page.goto('/')
  await page.evaluate((code) => localStorage.setItem('arena.code', JSON.stringify(code)), old)
  await page.goto('/play')
  const chosen = page.getByLabel('Bot', { exact: true })
  await expect(chosen.locator('option')).toHaveText(['My bot'])
  const saved = () => page.evaluate(() => (JSON.parse(localStorage.getItem('arena.bots')!) as string[]).map((b) => (JSON.parse(b) as { code: string }).code))
  expect(await saved()).toEqual([old])

  await page.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect(chosen.locator('option')).toHaveText(['My bot', 'My bot copy'])
  await expect(page.getByLabel('Opponent 1').locator('optgroup option')).toHaveText(['My bot', 'My bot copy'])

  page.once('dialog', (d) => void d.dismiss())
  await page.getByRole('button', { name: 'Delete' }).click()
  await expect(chosen.locator('option')).toHaveCount(2)
  page.once('dialog', (d) => void d.accept())
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.reload()
  await expect(chosen.locator('option')).toHaveText(['My bot'])
  expect(await saved()).toEqual([old])
})

test('messages jump to a paused turn, including after the match ends @phone', async ({ page }) => {
  await page.route('**/api/me', (route) => route.fulfill({ json: { user: null, github: false, dev: true, submissionsLeft: 5, current: null } }))
  await play(page, 'function act(o) { console.log("at " + o.turn); return "invalid" }')
  const slider = page.getByRole('slider', { name: 'Turn' })
  const observation = page.locator('.observation')
  await expect(observation.locator('pre')).toHaveCount(0)
  await page.getByRole('button', { name: 'Turn 1', exact: true }).first().click()
  await expect(slider).toHaveValue('1')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await observation.locator('summary').click()
  await expect(observation.locator('pre')).toContainText('"turn": 1')
  await expect(observation.locator('pre')).toContainText('"you": 0')
  await observation.locator('summary').click()
  await expect(observation.locator('pre')).toHaveCount(0)

  await slider.fill(await slider.getAttribute('max') ?? '0')
  await observation.locator('summary').click()
  await expect(observation.locator('pre')).toHaveText('null')
  await observation.locator('summary').click()
  await page.getByRole('button', { name: 'Speed 1 times. Change speed' }).click()
  await page.getByRole('button', { name: 'Speed 2 times. Change speed' }).click()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.locator('.verdict')).toContainText(/place|won/)
  // Repeating the same target must still seek after playback has moved on.
  await page.getByRole('button', { name: 'Turn 1', exact: true }).last().click()
  await expect(slider).toHaveValue('1')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await observation.locator('summary').click()
  await expect(observation.locator('pre')).toContainText('"turn": 1')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  await page.screenshot({ path: 'test-results/jump-to-turn-phone.png', fullPage: true })
})

test('save video downloads a WebM clip and hides when WebCodecs is unavailable', async ({ page }) => {
  await play(page)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save video' }).click(),
  ])
  expect(download.suggestedFilename()).toBe('arena-match.webm')
  const file = readFileSync((await download.path())!)
  expect(file.length).toBeGreaterThan(1000)
  expect(Array.from(file.subarray(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3])

  await page.addInitScript(() => {
    // @ts-expect-error simulating a browser without WebCodecs
    delete window.VideoEncoder
  })
  await play(page)
  await expect(page.getByRole('button', { name: 'Save video' })).toHaveCount(0)
})
