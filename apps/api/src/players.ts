import { hashBot } from '@arena/engine'
import { Hono } from 'hono'
import { clearSession, currentUser, devLoginAllowed, requireUser } from './auth.ts'
import { createCollegeRoutes } from './colleges.ts'
import { DAY, gameOf, Problem, type App, type Env } from './env.ts'
import { latestSeason, rank } from './tables.ts'
import type { League, Me, Row, SnapshotEntrant, Strike } from './types.ts'

/** For each game, because each game has its own ranked bot. */
export const SUBMISSIONS_A_DAY = 5
export const MAX_CODE_BYTES = 100 * 1024
const LEAGUES_EACH = 10
const LEAGUE_SIZE = 200
const STRIKES_SHOWN = 20

const today = () => Math.floor(Date.now() / DAY) * DAY

export const players = new Hono<App>()
players.route('/', createCollegeRoutes())

players.get('/me', async (c) => {
  const game = gameOf(c, c.req.query('game'))
  const user = await currentUser(c)
  const row =
    user &&
    (await c.env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM versions WHERE user_id = ?1 AND game = ?3 AND created_at >= ?2) AS used,
              (SELECT hash FROM versions WHERE user_id = ?1 AND game = ?3 ORDER BY id DESC LIMIT 1) AS current`,
    )
      .bind(user.id, today(), game)
      .first<{ used: number; current: string | null }>())
  return c.json<Me>({
    user,
    github: Boolean(c.env.GITHUB_CLIENT_ID),
    dev: devLoginAllowed(c),
    submissionsLeft: SUBMISSIONS_A_DAY - (row?.used ?? 0),
    current: row?.current ?? null,
  })
})

/** Hashes still referenced by open rounds, keyed as "<userId>/<hash>". */
async function openRoundHashes(env: Env, userId?: number): Promise<Set<string>> {
  const { results } = await env.DB.prepare('SELECT snapshot FROM rounds WHERE digest IS NULL').all<{ snapshot: string }>()
  const keep = new Set<string>()
  for (const row of results) {
    const entrants = JSON.parse(row.snapshot) as SnapshotEntrant[]
    for (const e of entrants) {
      if (!e.house && e.hash && (userId === undefined || e.id === userId)) {
        keep.add(`${e.id}/${e.hash}`)
      }
    }
  }
  return keep
}

async function removeUserCode(env: Env, userId: number, keepHashes: Set<string>): Promise<void> {
  const { results: versions } = await env.DB.prepare('SELECT id, hash FROM versions WHERE user_id = ?')
    .bind(userId)
    .all<{ id: number; hash: string }>()
  const prefix = `code/${userId}/`
  const keys = new Set<string>(versions.filter((v) => !keepHashes.has(v.hash)).map((v) => `${prefix}${v.hash}`))
  // Listing the prefix also catches orphaned files left behind when a submit hit the daily limit.
  let cursor: string | undefined
  do {
    const listed = await env.FILES.list({ prefix, ...(cursor ? { cursor } : {}) })
    for (const obj of listed.objects) {
      if (!keepHashes.has(obj.key.slice(prefix.length))) keys.add(obj.key)
    }
    cursor = listed.truncated ? listed.cursor : undefined
  } while (cursor)
  const list = [...keys]
  for (let i = 0; i < list.length; i += 1000) {
    await env.FILES.delete(list.slice(i, i + 1000))
  }
  const dropIds = versions.filter((v) => !keepHashes.has(v.hash)).map((v) => v.id)
  for (let i = 0; i < dropIds.length; i += 50) {
    const chunk = dropIds.slice(i, i + 50)
    await env.DB.prepare(`DELETE FROM versions WHERE id IN (${chunk.map(() => '?').join(',')})`)
      .bind(...chunk)
      .run()
  }
}

function hashesForUser(all: Set<string>, userId: number): Set<string> {
  const prefix = `${userId}/`
  const keep = new Set<string>()
  for (const entry of all) {
    if (entry.startsWith(prefix)) keep.add(entry.slice(prefix.length))
  }
  return keep
}

/** Deletes bot code that deleted accounts kept around while an open round still needed it. */
export async function cleanupDeletedCode(env: Env): Promise<void> {
  const { results } = await env.DB.prepare(
    "SELECT DISTINCT v.user_id FROM versions v JOIN users u ON u.id = v.user_id WHERE u.kind = 'deleted'",
  ).all<{ user_id: number }>()
  if (results.length === 0) return
  const keep = await openRoundHashes(env)
  for (const { user_id } of results) {
    await removeUserCode(env, user_id, hashesForUser(keep, user_id))
  }
}

players.post('/me/delete', async (c) => {
  const user = await requireUser(c)
  const { name } = await c.req.json<{ name?: unknown }>()
  if (typeof name !== 'string' || name !== user.name) {
    throw new Problem(400, `Type ${user.name} to confirm deleting your account`)
  }
  // Keep the user row so past matches still resolve to "Deleted player"; clear all sign-in identifiers.
  await c.env.DB.batch([
    c.env.DB.prepare(
      "UPDATE users SET kind = 'deleted', github_id = NULL, login = ?2, name = 'Deleted player' WHERE id = ?1",
    ).bind(user.id, `deleted.${user.id}`),
    c.env.DB.prepare('DELETE FROM league_members WHERE user_id = ?').bind(user.id),
    c.env.DB.prepare('DELETE FROM college_verifications WHERE user_id = ?').bind(user.id),
    c.env.DB.prepare(
      `UPDATE leagues SET owner_id = (SELECT user_id FROM league_members WHERE league_id = leagues.id ORDER BY user_id LIMIT 1)
       WHERE owner_id = ?1 AND EXISTS (SELECT 1 FROM league_members WHERE league_id = leagues.id)`,
    ).bind(user.id),
    c.env.DB.prepare('DELETE FROM leagues WHERE owner_id = ?').bind(user.id),
    c.env.DB.prepare('DELETE FROM ratings WHERE user_id = ?').bind(user.id),
    c.env.DB.prepare('DELETE FROM history WHERE user_id = ?').bind(user.id),
    c.env.DB.prepare('DELETE FROM strikes WHERE user_id = ?').bind(user.id),
  ])
  const keep = await openRoundHashes(c.env, user.id)
  await removeUserCode(c.env, user.id, hashesForUser(keep, user.id))
  clearSession(c)
  return c.json({ ok: true })
})

/** Why the signed-in player's bot got strikes lately. There is no way to ask for anyone else's. */
players.get('/me/strikes', async (c) => {
  const user = await requireUser(c)
  const game = gameOf(c, c.req.query('game'))
  const { results } = await c.env.DB.prepare(
    `SELECT s.match_id AS "match", s.turn, s.reason, s.disqualified
     FROM strikes s JOIN matches m ON m.id = s.match_id JOIN rounds r ON r.id = m.round_id
     WHERE s.user_id = ? AND r.game = ? ORDER BY s.match_id DESC, s.turn LIMIT ${STRIKES_SHOWN}`,
  )
    .bind(user.id, game)
    .all<Omit<Strike, 'disqualified'> & { disqualified: number }>()
  c.header('Cache-Control', 'private, no-store')
  return c.json<Strike[]>(results.map((s) => ({ ...s, disqualified: s.disqualified === 1 })))
})

/** Saves code as the player's new ranked version in one game. Shared with the local seed command. */
export async function submit(env: Env, userId: number, game: string, code: string): Promise<void> {
  if (new TextEncoder().encode(code).length > MAX_CODE_BYTES) throw new Problem(413, 'Bots can be at most 100 KB')
  const hash = await hashBot(code)
  const current = await env.DB.prepare('SELECT hash FROM versions WHERE user_id = ? AND game = ? ORDER BY id DESC LIMIT 1')
    .bind(userId, game)
    .first<{ hash: string }>()
  if (current?.hash === hash) throw new Problem(409, 'This exact code is already your ranked bot')
  await env.FILES.put(`code/${userId}/${hash}`, code)
  // Counting and saving in one statement, so two quick clicks cannot both take the last slot.
  const saved = await env.DB.prepare(
    `INSERT INTO versions (user_id, game, hash, created_at) SELECT ?1, ?2, ?3, ?4
     WHERE (SELECT COUNT(*) FROM versions WHERE user_id = ?1 AND game = ?2 AND created_at >= ?5) < ${SUBMISSIONS_A_DAY}`,
  )
    .bind(userId, game, hash, Date.now(), today())
    .run()
  if (saved.meta.changes === 0) {
    throw new Problem(429, `You have used all ${SUBMISSIONS_A_DAY} submissions for today. They reset at midnight UTC`)
  }
}

players.post('/submissions', async (c) => {
  const user = await requireUser(c)
  const { code, game } = await c.req.json<{ code?: unknown; game?: unknown }>()
  if (typeof code !== 'string' || code.trim() === '') throw new Problem(400, 'There is no code to submit')
  await submit(c.env, user.id, gameOf(c, game), code)
  return c.json({ ok: true })
})

players.get('/leagues', async (c) => {
  const user = await requireUser(c)
  const { results } = await c.env.DB.prepare(
    'SELECT l.code, l.name FROM league_members m JOIN leagues l ON l.id = m.league_id WHERE m.user_id = ? ORDER BY l.name',
  )
    .bind(user.id)
    .all<Pick<League, 'code' | 'name'>>()
  return c.json(results)
})

players.post('/leagues', async (c) => {
  const user = await requireUser(c)
  const { name } = await c.req.json<{ name?: unknown }>()
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 40) {
    throw new Problem(400, 'Give the league a name of 2 to 40 letters')
  }
  const code = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => (b % 36).toString(36)).join('')
  const [made] = await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO leagues (code, name, owner_id, created_at) SELECT ?1, ?2, ?3, ?4
       WHERE (SELECT COUNT(*) FROM leagues WHERE owner_id = ?3) < ${LEAGUES_EACH}`,
    ).bind(code, name.trim(), user.id, Date.now()),
    c.env.DB.prepare('INSERT INTO league_members (league_id, user_id) SELECT id, owner_id FROM leagues WHERE code = ?').bind(code),
  ])
  if (made!.meta.changes === 0) throw new Problem(429, `You can start at most ${LEAGUES_EACH} leagues`)
  return c.json({ code })
})

async function findLeague(env: Env, code: string) {
  const league = await env.DB.prepare(
    'SELECT l.id, l.code, l.name, l.kind, u.name AS owner FROM leagues l JOIN users u ON u.id = l.owner_id WHERE l.code = ?',
  )
    .bind(code)
    .first<{ id: number; code: string; name: string; kind: string; owner: string }>()
  if (!league) throw new Problem(404, 'That league does not exist. Check the invite link')
  return league
}

players.get('/leagues/:code', async (c) => {
  const game = gameOf(c, c.req.query('game'))
  const { id, code, name, owner } = await findLeague(c.env, c.req.param('code'))
  const user = await currentUser(c)
  const season = await latestSeason(c.env, game)
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.login, u.name, u.kind, COALESCE(r.points, 0) AS points, COALESCE(r.played, 0) AS played, COALESCE(r.wins, 0) AS wins
     FROM league_members m JOIN users u ON u.id = m.user_id
     LEFT JOIN ratings r ON r.user_id = u.id AND r.season_id = ?
     WHERE m.league_id = ? ORDER BY (r.points IS NULL), r.points DESC, u.id`,
  )
    .bind(season?.id ?? 0, id)
    .all<Omit<Row, 'rank'> & { id: number }>()
  return c.json<League>({
    code,
    name,
    owner,
    member: results.some((r) => r.id === user?.id),
    rows: rank(results.map(({ login, name, kind, points, played, wins }) => ({ login, name, kind, points, played, wins }))),
  })
})

players.post('/leagues/:code/join', async (c) => {
  const user = await requireUser(c)
  const league = await findLeague(c.env, c.req.param('code'))
  if (league.kind === 'college') {
    throw new Problem(403, 'College leagues require academic email verification')
  }
  const members = 'SELECT COUNT(*) FROM league_members WHERE league_id = ?1'
  await c.env.DB.prepare(`INSERT OR IGNORE INTO league_members (league_id, user_id) SELECT ?1, ?2 WHERE (${members}) < ${LEAGUE_SIZE}`)
    .bind(league.id, user.id)
    .run()
  const joined = await c.env.DB.prepare('SELECT 1 FROM league_members WHERE league_id = ? AND user_id = ?')
    .bind(league.id, user.id)
    .first()
  if (!joined) throw new Problem(409, `This league is full (${LEAGUE_SIZE} players)`)
  return c.json({ ok: true })
})

players.post('/leagues/:code/leave', async (c) => {
  const user = await requireUser(c)
  const league = await findLeague(c.env, c.req.param('code'))
  await c.env.DB.prepare('DELETE FROM league_members WHERE league_id = ? AND user_id = ?').bind(league.id, user.id).run()
  return c.json({ ok: true })
})
