import { afterAll, afterEach, expect, test, vi } from 'vitest'
import { safeNext, saveGitHubUser } from '../src/auth.ts'
import app from '../src/index.ts'
import type { League, Me } from '../src/types.ts'
import { cookieOf, env, get, platform, session, signIn } from './helpers.ts'

afterAll(() => platform.close())
afterEach(() => {
  vi.unstubAllGlobals()
  delete env.GITHUB_CLIENT_ID
})
const status = async (response: Promise<Response>) => (await response).status

test('submitting needs a sign-in, and a forged or expired session is not one', async () => {
  const code = 'function act() { return "up" }'
  expect(await status(session()('/submissions', { code }))).toBe(401)
  expect(await status(session('arena_session=1.99999999999999.AAAA')('/submissions', { code }))).toBe(401)
  const asha = await signIn('asha')
  expect(await status(asha('/submissions', { code }))).toBe(200)
  expect(await get<Me>(asha('/me'))).toMatchObject({ user: { login: 'asha' }, submissionsLeft: 4, current: expect.any(String) })
  vi.useFakeTimers({ now: Date.now() + 31 * 86_400_000, toFake: ['Date'] })
  expect((await get<Me>(asha('/me'))).user).toBeNull()
  vi.useRealTimers()
})

test('other sites cannot act for a signed-in player', async () => {
  const ravi = await signIn('ravi')
  for (const site of ['cross-site', 'same-site', 'none', '']) {
    expect(await status(ravi('/submissions', { code: 'x' }, { 'Sec-Fetch-Site': site }))).toBe(403)
  }
})

test('five submissions a day, even when sent together', async () => {
  const eager = await signIn('eager')
  const sent = await Promise.all(Array.from({ length: 8 }, (_, i) => status(eager('/submissions', { code: `// ${i}` }))))
  expect(sent.filter((s) => s === 200)).toHaveLength(5)
  expect(sent.filter((s) => s === 429)).toHaveLength(3)
})

test('bad submissions are refused with a reason', async () => {
  const meera = await signIn('meera')
  expect(await status(meera('/submissions', { code: '  ' }))).toBe(400)
  expect(await status(meera('/submissions', { code: 7 }))).toBe(400)
  expect(await status(meera('/submissions', { code: 'x'.repeat(100 * 1024 + 1) }))).toBe(413)
  expect(await status(meera('/submissions', { code: '\n'.repeat(600 * 1024) }))).toBe(413)
  expect(await status(meera('/submissions', { code: '"'.repeat(100 * 1024) }))).toBe(200)
  const again = await meera('/submissions', { code: '"'.repeat(100 * 1024) })
  expect([again.status, await get(again)]).toEqual([409, { error: 'This exact code is already your ranked bot' }])
})

test('signing in as anyone only works on a local address with the local setting', async () => {
  const attempt = (url: string, vars = env) =>
    app.fetch(new Request(url, { method: 'POST', headers: { 'Sec-Fetch-Site': 'same-origin' }, body: '{"login":"x"}' }), vars)
  expect((await attempt('http://localhost/api/auth/dev')).status).toBe(200)
  expect((await attempt('https://arena.example/api/auth/dev')).status).toBe(404)
  expect((await attempt('http://localhost/api/auth/dev', { ...env, DEV_LOGIN: undefined })).status).toBe(404)
  // Logins with a dot belong to house and sample bots.
  expect(await status(session()('/auth/dev', { login: 'house.wobble' }))).toBe(400)
})

test('GitHub sign-in checks the state and never sends people to another site', async () => {
  env.GITHUB_CLIENT_ID = 'client'
  const start = await session()('/auth/github?next=/leaderboard')
  const target = new URL(start.headers.get('Location')!)
  expect(target.origin + target.pathname).toBe('https://github.com/login/oauth/authorize')
  const state = target.searchParams.get('state')

  const github = vi.fn(async (url: string) =>
    Response.json(url.includes('access_token') ? { access_token: 't' } : { id: 77, login: 'octo-cat' }),
  )
  vi.stubGlobal('fetch', github)
  const forged = await session(cookieOf(start))('/auth/callback?code=c&state=wrong')
  expect(forged.headers.get('Location')).toBe('/play?signin=failed')
  expect(github).not.toHaveBeenCalled()

  const back = await session(cookieOf(start))(`/auth/callback?code=c&state=${state}`)
  expect(back.headers.get('Location')).toBe('/leaderboard')
  expect(await get<Me>(session(cookieOf(back))('/me'))).toMatchObject({ user: { login: 'octo-cat' }, github: true })

  for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', '/\t/evil.example', undefined]) {
    expect(safeNext(bad)).toBe('/play')
  }
})

test('a GitHub login that changed hands does not hand over the account', async () => {
  const first = await saveGitHubUser(env, 1, 'popular')
  const second = await saveGitHubUser(env, 2, 'popular')
  expect(second).not.toBe(first)
  expect(await saveGitHubUser(env, 1, 'renamed')).toBe(first)
  const { results } = await env.DB.prepare('SELECT login FROM users WHERE github_id IN (1, 2) ORDER BY github_id').all()
  expect(results).toEqual([{ login: 'renamed' }, { login: 'popular' }])
})

test('leagues work by invite link', async () => {
  const [owner, friend] = [await signIn('owner'), await signIn('friend')]
  expect(await status(owner('/leagues', { name: 'x' }))).toBe(400)
  const { code } = await get<{ code: string }>(owner('/leagues', { name: ' Hostel 4 ' }))
  expect(await get<League>(friend(`/leagues/${code}`))).toMatchObject({ name: 'Hostel 4', owner: 'owner', member: false })
  expect(await status(session()(`/leagues/${code}/join`, {}))).toBe(401)
  for (let i = 0; i < 2; i++) expect(await status(friend(`/leagues/${code}/join`, {}))).toBe(200)
  const league = await get<League>(friend(`/leagues/${code}`))
  expect(league.member).toBe(true)
  expect(league.rows.map((r) => r.login)).toEqual(['owner', 'friend'])
  expect(await get(friend('/leagues'))).toEqual([{ code, name: 'Hostel 4' }])
  await friend(`/leagues/${code}/leave`, {})
  expect((await get<League>(friend(`/leagues/${code}`))).rows).toHaveLength(1)
  expect(await status(friend('/leagues/nope'))).toBe(404)
})
