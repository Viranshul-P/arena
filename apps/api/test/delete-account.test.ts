import { loadBot } from '@arena/runner'
import { planLadder, playLadder, runLadder, uploadLadder } from '@arena/runner/ladder'
import { afterAll, expect, test } from 'vitest'
import { saveGitHubUser } from '../src/auth.ts'
import type { League, Leaderboard, Me, Profile } from '../src/types.ts'
import { cookieOf, env, get, ladder, platform, session, signIn } from './helpers.ts'

afterAll(() => platform.close())

const status = async (response: Promise<Response>) => (await response).status

async function listCodeKeys(userId: number): Promise<string[]> {
  const keys: string[] = []
  let cursor: string | undefined
  do {
    const listed = await env.FILES.list({ prefix: `code/${userId}/`, ...(cursor ? { cursor } : {}) })
    keys.push(...listed.objects.map((o) => o.key))
    cursor = listed.truncated ? listed.cursor : undefined
  } while (cursor)
  return keys
}

test('deleting requires sign-in, same-origin, and the exact player name', async () => {
  const tara = await signIn('tara')
  expect(await status(session()('/me/delete', { name: 'tara' }))).toBe(401)
  expect(await status(tara('/me/delete', { name: 'tara' }, { 'Sec-Fetch-Site': 'cross-site' }))).toBe(403)
  expect(await status(tara('/me/delete', {}))).toBe(400)
  expect(await status(tara('/me/delete', { name: 'TARA' }))).toBe(400)
  expect(await status(tara('/me/delete', { name: 'other' }))).toBe(400)
  expect((await get<Me>(tara('/me'))).user?.login).toBe('tara')
})

test('deleting removes data and code, transfers or deletes leagues, keeps matches readable, and allows a fresh account', async () => {
  const userId = await saveGitHubUser(env, 9001, 'maya')
  const { setSignedCookie } = await import('hono/cookie')
  const { Hono } = await import('hono')
  // Create a real signed session for the GitHub user.
  const helper = new Hono()
  helper.get('/', async (c) => {
    await setSignedCookie(c, 'arena_session', `${userId}.${Date.now() + 86_400_000}`, env.SESSION_SECRET!, { path: '/' })
    return c.text('ok')
  })
  const maya = session(cookieOf(await helper.request('http://localhost/')))
  const friend1 = await signIn('arjun')
  const friend2 = await signIn('neha')
  const otherOwner = await signIn('kabir')

  const friend1Id = (await get<Me>(friend1('/me'))).user!.id
  const friend2Id = (await get<Me>(friend2('/me'))).user!.id
  expect(friend1Id).toBeLessThan(friend2Id)

  await maya('/submissions', { code: `${loadBot('flood').code}\n// v1` })
  await maya('/submissions', { code: `${loadBot('greedy').code}\n// v2\nfunction act() { throw new Error('strike') }` })
  await friend1('/submissions', { code: `${loadBot('flood').code}\n// arjun` })
  // Orphan file simulating a submission that failed after writing to R2.
  await env.FILES.put(`code/${userId}/orphan`, '// orphan')

  // Owned league with two other members (transfers to lowest user_id: arjun).
  const { code: sharedCode } = await get<{ code: string }>(maya('/leagues', { name: 'Shared' }))
  await friend2(`/leagues/${sharedCode}/join`, {})
  await friend1(`/leagues/${sharedCode}/join`, {})
  // Owned league with no other members (deleted).
  const { code: soloCode } = await get<{ code: string }>(maya('/leagues', { name: 'Solo' }))
  // League owned by someone else (maya leaves).
  const { code: kabirCode } = await get<{ code: string }>(otherOwner('/leagues', { name: 'Kabir Club' }))
  await maya(`/leagues/${kabirCode}/join`, {})

  await runLadder(ladder, 'delete-one', () => {})
  expect((await listCodeKeys(userId)).length).toBeGreaterThanOrEqual(2)

  // Remember a match with maya and a match without maya (if any).
  const mayaProfile = await get<Profile>(session()('/players/maya'))
  const sharedMatch = mayaProfile.matches.find((m) => m.void_reason === null && m.players.some((p) => p.login === 'arjun'))!
  expect(sharedMatch).toBeDefined()

  const deleted = await maya('/me/delete', { name: 'maya' })
  expect(deleted.status).toBe(200)
  expect(deleted.headers.getSetCookie().join(';')).toMatch(/arena_session=;/)

  // Old session stops working immediately.
  expect((await get<Me>(maya('/me'))).user).toBeNull()
  expect(await status(maya('/submissions', { code: 'function act() { return "up" }' }))).toBe(401)
  expect(await status(maya('/me/strikes'))).toBe(401)
  expect(await status(maya('/me/delete', { name: 'maya' }))).toBe(401)

  // User row anonymized; GitHub ID and login freed.
  const row = await env.DB.prepare('SELECT kind, github_id, login, name FROM users WHERE id = ?')
    .bind(userId)
    .first<{ kind: string; github_id: number | null; login: string; name: string }>()
  expect(row).toEqual({ kind: 'deleted', github_id: null, login: `deleted.${userId}`, name: 'Deleted player' })

  // Code files and versions are gone from storage and database.
  expect(await listCodeKeys(userId)).toEqual([])
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM versions WHERE user_id = ?').bind(userId).first<{ n: number }>()).toEqual({ n: 0 })

  // Ratings, history, and strikes are gone.
  for (const table of ['ratings', 'history', 'strikes', 'league_members']) {
    expect(
      await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).bind(userId).first<{ n: number }>(),
      table,
    ).toEqual({ n: 0 })
  }

  // Hidden from leaderboard and profile routes.
  const board = await get<Leaderboard>(session()('/leaderboard'))
  expect(board.rows.some((r) => r.login === 'maya' || r.login === `deleted.${userId}`)).toBe(false)
  expect(await status(session()('/players/maya'))).toBe(404)
  expect(await status(session()(`/players/deleted.${userId}`))).toBe(404)

  // Leagues updated as agreed.
  const shared = await get<League>(friend1(`/leagues/${sharedCode}`))
  expect(shared.owner).toBe('arjun')
  expect(shared.rows.map((r) => r.login)).toEqual(['arjun', 'neha'])
  expect(await status(friend1(`/leagues/${soloCode}`))).toBe(404)
  expect((await get<League>(otherOwner(`/leagues/${kabirCode}`))).rows.map((r) => r.login)).toEqual(['kabir'])

  // Past matches stay readable for rivals, showing "Deleted player".
  const arjunProfile = await get<Profile>(session()('/players/arjun'))
  const arjunMatch = arjunProfile.matches.find((m) => m.id === sharedMatch.id)!
  expect(arjunMatch.players.find((p) => p.login === `deleted.${userId}`)?.name).toBe('Deleted player')

  // Replay endpoint replaces only the deleted player's name and drops immutable caching.
  const replayResponse = await session()(`/matches/${sharedMatch.id}`)
  expect(replayResponse.status).toBe(200)
  expect(replayResponse.headers.get('Cache-Control')).not.toContain('immutable')
  const replay = (await replayResponse.json()) as { bots: { name: string }[] }
  const seatRow = await env.DB.prepare('SELECT seat FROM match_players WHERE match_id = ? AND user_id = ?')
    .bind(sharedMatch.id, userId)
    .first<{ seat: number }>()
  expect(replay.bots[seatRow!.seat]!.name).toBe('Deleted player')
  expect(replay.bots.filter((b) => b.name === 'maya')).toHaveLength(0)

  // Signing in again with the same GitHub ID creates a fresh account.
  const freshId = await saveGitHubUser(env, 9001, 'maya')
  expect(freshId).not.toBe(userId)
  const freshProfile = await get<Profile>(session()('/players/maya'))
  expect(freshProfile).toMatchObject({ login: 'maya', kind: 'player', versions: 0, standing: null, history: [], matches: [] })
})

test('an open round still finishes after a player deletes their account, then cleans up their code', async () => {
  const leaving = await signIn('leaving')
  const staying = await signIn('staying')
  const leavingId = (await get<Me>(leaving('/me'))).user!.id

  await leaving('/submissions', { code: `${loadBot('random').code}\n// old` })
  await leaving('/submissions', { code: `${loadBot('flood').code}\n// current` })
  await staying('/submissions', { code: `${loadBot('greedy').code}\n// staying` })

  // Open the round before deleting, then delete the account while it is still open.
  const planned = await planLadder(ladder, 'delete-open')
  const entrant = planned.round.entrants.find((e) => e.id === leavingId)!
  expect(entrant).toBeDefined()
  expect(await listCodeKeys(leavingId)).toHaveLength(2)

  expect(await status(leaving('/me/delete', { name: 'leaving' }))).toBe(200)
  expect((await get<Me>(leaving('/me'))).user).toBeNull()

  // Old unused version is deleted right away; the open round's version stays until the round closes.
  expect(await listCodeKeys(leavingId)).toEqual([`code/${leavingId}/${entrant.hash}`])

  // Planning and playing the already-open round still works from scratch.
  const file = await planLadder(ladder, 'delete-open')
  const outcomes = await playLadder(file)
  const { applied } = await uploadLadder(ladder, 'delete-open', outcomes)
  expect(applied).toBe(true)

  // Code and version row are now cleaned up.
  expect(await listCodeKeys(leavingId)).toEqual([])
  expect(
    await env.DB.prepare('SELECT COUNT(*) AS n FROM versions WHERE user_id = ?').bind(leavingId).first<{ n: number }>(),
  ).toEqual({ n: 0 })

  // The deleted player is not re-added to ratings, history, or strikes.
  for (const table of ['ratings', 'history', 'strikes']) {
    expect(
      await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).bind(leavingId).first<{ n: number }>(),
      table,
    ).toEqual({ n: 0 })
  }

  // Matches from the open round still show "Deleted player" for staying players and in replays.
  const stayingProfile = await get<Profile>(session()('/players/staying'))
  const match = stayingProfile.matches.find((m) => m.void_reason === null && m.players.some((p) => p.login === `deleted.${leavingId}`))!
  expect(match).toBeDefined()
  const replay = (await get<{ bots: { name: string }[] }>(session()(`/matches/${match.id}`)))
  expect(replay.bots.some((b) => b.name === 'Deleted player')).toBe(true)
  expect(replay.bots.some((b) => b.name === 'leaving')).toBe(false)

  // A later round does not include the deleted player.
  const next = await planLadder(ladder, 'delete-after')
  expect(next.round.entrants.some((e) => e.id === leavingId)).toBe(false)
})
