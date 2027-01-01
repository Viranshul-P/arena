import { hashBot } from '@arena/engine'
import { Hono } from 'hono'
import { currentUser, devLoginAllowed, requireUser } from './auth.ts'
import { DAY, GAME, Problem, type App, type Env } from './env.ts'
import { latestSeason, rank } from './tables.ts'
import type { League, Me, Row, Strike } from './types.ts'

export const SUBMISSIONS_A_DAY = 5
export const MAX_CODE_BYTES = 100 * 1024
const LEAGUES_EACH = 10
const LEAGUE_SIZE = 200
const STRIKES_SHOWN = 20

const today = () => Math.floor(Date.now() / DAY) * DAY

export const players = new Hono<App>()

players.get('/me', async (c) => {
  const user = await currentUser(c)
  const row =
    user &&
    (await c.env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM versions WHERE user_id = ?1 AND created_at >= ?2) AS used,
              (SELECT hash FROM versions WHERE user_id = ?1 AND game = ?3 ORDER BY id DESC LIMIT 1) AS current`,
    )
      .bind(user.id, today(), GAME)
      .first<{ used: number; current: string | null }>())
  return c.json<Me>({
    user,
    github: Boolean(c.env.GITHUB_CLIENT_ID),
    dev: devLoginAllowed(c),
    submissionsLeft: SUBMISSIONS_A_DAY - (row?.used ?? 0),
    current: row?.current ?? null,
  })
})

/** Why the signed-in player's bot got strikes lately. There is no way to ask for anyone else's. */
players.get('/me/strikes', async (c) => {
  const user = await requireUser(c)
  const { results } = await c.env.DB.prepare(
    `SELECT match_id AS "match", turn, reason, disqualified FROM strikes WHERE user_id = ?
     ORDER BY match_id DESC, turn LIMIT ${STRIKES_SHOWN}`,
  )
    .bind(user.id)
    .all<Omit<Strike, 'disqualified'> & { disqualified: number }>()
  c.header('Cache-Control', 'private, no-store')
  return c.json<Strike[]>(results.map((s) => ({ ...s, disqualified: s.disqualified === 1 })))
})

/** Saves code as the player's new ranked version. Shared with the local seed command. */
export async function submit(env: Env, userId: number, code: string): Promise<void> {
  if (new TextEncoder().encode(code).length > MAX_CODE_BYTES) throw new Problem(413, 'Bots can be at most 100 KB')
  const hash = await hashBot(code)
  const current = await env.DB.prepare('SELECT hash FROM versions WHERE user_id = ? AND game = ? ORDER BY id DESC LIMIT 1')
    .bind(userId, GAME)
    .first<{ hash: string }>()
  if (current?.hash === hash) throw new Problem(409, 'This exact code is already your ranked bot')
  await env.FILES.put(`code/${userId}/${hash}`, code)
  // Counting and saving in one statement, so two quick clicks cannot both take the last slot.
  const saved = await env.DB.prepare(
    `INSERT INTO versions (user_id, game, hash, created_at) SELECT ?1, ?2, ?3, ?4
     WHERE (SELECT COUNT(*) FROM versions WHERE user_id = ?1 AND created_at >= ?5) < ${SUBMISSIONS_A_DAY}`,
  )
    .bind(userId, GAME, hash, Date.now(), today())
    .run()
  if (saved.meta.changes === 0) {
    throw new Problem(429, `You have used all ${SUBMISSIONS_A_DAY} submissions for today. They reset at midnight UTC`)
  }
}

players.post('/submissions', async (c) => {
  const user = await requireUser(c)
  const { code } = await c.req.json<{ code?: unknown }>()
  if (typeof code !== 'string' || code.trim() === '') throw new Problem(400, 'There is no code to submit')
  await submit(c.env, user.id, code)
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
    c.env.DB.prepare('INSERT INTO league_members SELECT id, owner_id FROM leagues WHERE code = ?').bind(code),
  ])
  if (made!.meta.changes === 0) throw new Problem(429, `You can start at most ${LEAGUES_EACH} leagues`)
  return c.json({ code })
})

async function findLeague(env: Env, code: string) {
  const league = await env.DB.prepare(
    'SELECT l.id, l.code, l.name, u.name AS owner FROM leagues l JOIN users u ON u.id = l.owner_id WHERE l.code = ?',
  )
    .bind(code)
    .first<{ id: number; code: string; name: string; owner: string }>()
  if (!league) throw new Problem(404, 'That league does not exist. Check the invite link')
  return league
}

players.get('/leagues/:code', async (c) => {
  const { id, code, name, owner } = await findLeague(c.env, c.req.param('code'))
  const user = await currentUser(c)
  const season = await latestSeason(c.env)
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
  const members = 'SELECT COUNT(*) FROM league_members WHERE league_id = ?1'
  await c.env.DB.prepare(`INSERT OR IGNORE INTO league_members SELECT ?1, ?2 WHERE (${members}) < ${LEAGUE_SIZE}`)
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
