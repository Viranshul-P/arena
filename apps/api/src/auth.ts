import { Hono } from 'hono'
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import { Problem, type App, type Ctx, type Env } from './env.ts'
import type { Me } from './types.ts'

const SESSION = 'arena_session'
const STATE = 'arena_oauth'
const SESSION_DAYS = 30

export type User = NonNullable<Me['user']>

function secret(env: Env): string {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
  return env.SESSION_SECRET
}

const options = (c: Ctx, maxAge: number) =>
  ({ path: '/', httpOnly: true, sameSite: 'Lax', secure: new URL(c.req.url).protocol === 'https:', maxAge }) as const

/** Both the setting and a local address are needed, so a copied setting cannot open up a real site. */
export function devLoginAllowed(c: Ctx): boolean {
  return c.env.DEV_LOGIN === 'true' && ['localhost', '127.0.0.1'].includes(new URL(c.req.url).hostname)
}

async function startSession(c: Ctx, userId: number) {
  const seconds = SESSION_DAYS * 86_400
  await setSignedCookie(c, SESSION, `${userId}.${Date.now() + seconds * 1000}`, secret(c.env), options(c, seconds))
}

export async function currentUser(c: Ctx): Promise<User | null> {
  const cookie = await getSignedCookie(c, secret(c.env), SESSION)
  if (!cookie) return null
  const [id, expires] = cookie.split('.').map(Number)
  if (!id || !expires || expires < Date.now()) return null
  return c.env.DB.prepare("SELECT id, login, name FROM users WHERE id = ? AND kind <> 'deleted'").bind(id).first<User>()
}

export function clearSession(c: Ctx) {
  deleteCookie(c, SESSION, { path: '/' })
}

export async function requireUser(c: Ctx): Promise<User> {
  const user = await currentUser(c)
  if (!user) throw new Problem(401, 'Sign in first')
  return user
}

/** Only paths on this site, so a sign-in link cannot send people somewhere else afterwards. */
export function safeNext(next: string | undefined): string {
  if (!next || !next.startsWith('/') || /^\/[/\\]/.test(next) || /[\r\n\t]/.test(next)) return '/play'
  return next
}

export const auth = new Hono<App>()

auth.get('/github', async (c) => {
  if (!c.env.GITHUB_CLIENT_ID) throw new Problem(404, 'GitHub sign-in is not set up here')
  const state = crypto.randomUUID()
  await setSignedCookie(c, STATE, `${state} ${safeNext(c.req.query('next'))}`, secret(c.env), options(c, 600))
  // No scopes: Arena only needs the public id and login.
  const query = new URLSearchParams({ client_id: c.env.GITHUB_CLIENT_ID, state })
  return c.redirect(`https://github.com/login/oauth/authorize?${query}`)
})

auth.get('/callback', async (c) => {
  const cookie = await getSignedCookie(c, secret(c.env), STATE)
  deleteCookie(c, STATE, { path: '/' })
  const [state, next] = cookie ? cookie.split(' ') : []
  const code = c.req.query('code')
  // The person pressed Cancel on GitHub, or the link is old or forged.
  if (!code || !state || state !== c.req.query('state')) return c.redirect('/play?signin=failed')

  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: c.env.GITHUB_CLIENT_ID, client_secret: c.env.GITHUB_CLIENT_SECRET, code }),
  })
  const { access_token: token } = (await response.json()) as { access_token?: string }
  if (!token) return c.redirect('/play?signin=failed')
  const profile = await fetch('https://api.github.com/user', {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'arena' },
  })
  if (!profile.ok) return c.redirect('/play?signin=failed')
  // The token is dropped here. Arena never stores it.
  const { id, login } = (await profile.json()) as { id: number; login: string }
  await startSession(c, await saveGitHubUser(c.env, id, login))
  return c.redirect(safeNext(next))
})

export async function saveGitHubUser(env: Env, githubId: number, login: string): Promise<number> {
  const [, saved] = await env.DB.batch<{ id: number }>([
    // GitHub logins can be given up and taken by someone else. The number is what identifies a person.
    env.DB.prepare(
      "UPDATE users SET login = 'old.' || id, name = 'old.' || id WHERE login = ? AND github_id IS NOT ?",
    ).bind(login, githubId),
    env.DB.prepare(
      `INSERT INTO users (github_id, login, name, created_at) VALUES (?1, ?2, ?2, ?3)
       ON CONFLICT (github_id) DO UPDATE SET login = ?2, name = ?2 RETURNING id`,
    ).bind(githubId, login, Date.now()),
  ])
  return saved!.results[0]!.id
}

auth.post('/dev', async (c) => {
  if (!devLoginAllowed(c)) throw new Problem(404, 'Not found')
  const { login } = await c.req.json<{ login?: unknown }>()
  if (typeof login !== 'string' || !/^[a-z\d](?:-?[a-z\d]){0,38}$/i.test(login)) {
    throw new Problem(400, 'Use letters, digits and single dashes')
  }
  const user = await c.env.DB.prepare(
    `INSERT INTO users (login, name, created_at) VALUES (?1, ?1, ?2)
     ON CONFLICT (login) DO UPDATE SET login = login RETURNING id`,
  )
    .bind(login, Date.now())
    .first<{ id: number }>()
  await startSession(c, user!.id)
  return c.json({ ok: true })
})

auth.post('/logout', (c) => {
  clearSession(c)
  return c.json({ ok: true })
})
