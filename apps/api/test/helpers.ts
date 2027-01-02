import { rules } from '@arena/games'
import { openPlatform } from '../scripts/platform.ts'
import { createApp } from '../src/app.ts'

/** A second game that only the tests know. The site's own list does not have it. */
export const TEST_GAME = 'low-bid'
export const platform = await openPlatform(true, { app: createApp([...rules.map((g) => g.id), TEST_GAME]) })
export const { env, request, ladder } = platform

export type Session = (path: string, body?: unknown, headers?: Record<string, string>) => Promise<Response>

/** Calls the API like the site does. A body makes it a POST. */
export function session(cookie = ''): Session {
  return (path, body, headers = {}) =>
    request(`/api${path}`, {
      headers: { Cookie: cookie, 'Sec-Fetch-Site': 'same-origin', ...headers },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    })
}
export const cookieOf = (response: Response) =>
  response.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')

export async function signIn(login: string): Promise<Session> {
  return session(cookieOf(await session()('/auth/dev', { login })))
}
export const get = async <T>(response: Response | Promise<Response>) => (await response).json() as Promise<T>

/** Every row of every table, to prove that nothing changed. */
export async function dump() {
  const names = ['users', 'versions', 'seasons', 'rounds', 'ratings', 'history', 'matches', 'match_players', 'strikes']
  const rows = await env.DB.batch(names.map((name) => env.DB.prepare(`SELECT * FROM ${name}`)))
  return Object.fromEntries(names.map((name, i) => [name, rows[i]!.results]))
}
