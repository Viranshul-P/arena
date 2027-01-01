import { Hono } from 'hono'
import { currentUser, requireUser } from './auth.ts'
import { Problem, type App, type Env } from './env.ts'
import { latestSeason } from './tables.ts'
import type { CollegeRow } from './types.ts'

export const TOP_N_PLAYERS = 5
export const MIN_ACTIVE_PLAYERS = 3
export const VERIFICATION_TTL_MS = 15 * 60 * 1000
export const DEFAULT_ACADEMIC_DOMAINS = ['.edu', '.ac.in', '.ac.uk', '.edu.au']

export type Mailer = (to: string, code: string, collegeName: string) => Promise<void>

const defaultMailer: Mailer = async () => {
  // No-op default transport: raw email is never logged or persisted.
}

/** Checks whether an email address belongs to an allowlisted academic domain. */
export function isAcademicEmail(email: string, configured?: string): boolean {
  const trimmed = email.trim().toLowerCase()
  const at = trimmed.lastIndexOf('@')
  if (at <= 0 || at === trimmed.length - 1) return false
  const domain = trimmed.slice(at + 1)
  if (!domain.includes('.') || /\s/.test(trimmed)) return false
  const allowlist = configured
    ? configured
        .split(',')
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean)
    : DEFAULT_ACADEMIC_DOMAINS
  return allowlist.some((suffix) => domain.endsWith(suffix) && domain.length > suffix.length)
}

/** Computes SHA-256 hex digest of code + college_id + user_id + expires_at. */
export async function hashVerificationCode(
  code: string,
  collegeId: number,
  userId: number,
  expiresAt: number,
): Promise<string> {
  const payload = `${code}:${collegeId}:${userId}:${expiresAt}`
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Scores colleges by the average of their top N active players, requiring a minimum active count. */
export function scoreColleges(
  entries: { code: string; name: string; member: boolean; activePoints: number[]; totalPlayers: number }[],
): CollegeRow[] {
  const ranked = entries
    .filter((e) => e.activePoints.length >= MIN_ACTIVE_PLAYERS)
    .map((e) => {
      const top = [...e.activePoints].sort((a, b) => b - a).slice(0, TOP_N_PLAYERS)
      const avg = Math.round(top.reduce((sum, p) => sum + p, 0) / top.length)
      return {
        rank: 0,
        code: e.code,
        name: e.name,
        score: avg,
        activePlayers: e.activePoints.length,
        totalPlayers: e.totalPlayers,
        member: e.member,
      }
    })
    .sort((a, b) => b.score - a.score || b.activePlayers - a.activePlayers || a.name.localeCompare(b.name))

  ranked.forEach((row, idx) => {
    row.rank = idx + 1
  })
  return ranked
}

async function findCollege(env: Env, code: string) {
  const college = await env.DB.prepare("SELECT id, code, name FROM leagues WHERE code = ? AND kind = 'college'")
    .bind(code)
    .first<{ id: number; code: string; name: string }>()
  if (!college) throw new Problem(404, 'That college league does not exist')
  return college
}

export function createCollegeRoutes(mailer: Mailer = defaultMailer) {
  const app = new Hono<App>()

  app.get('/colleges', async (c) => {
    const user = await currentUser(c)
    const season = await latestSeason(c.env)
    const { results } = await c.env.DB.prepare(
      `SELECT l.id, l.code, l.name, m.user_id, COALESCE(r.points, 0) AS points, COALESCE(r.played, 0) AS played
       FROM leagues l
       LEFT JOIN league_members m ON m.league_id = l.id
       LEFT JOIN ratings r ON r.user_id = m.user_id AND r.season_id = ?
       WHERE l.kind = 'college'`,
    )
      .bind(season?.id ?? 0)
      .all<{ id: number; code: string; name: string; user_id: number | null; points: number; played: number }>()

    const grouped = new Map<
      number,
      { code: string; name: string; member: boolean; activePoints: number[]; totalPlayers: number }
    >()
    for (const row of results) {
      let entry = grouped.get(row.id)
      if (!entry) {
        entry = { code: row.code, name: row.name, member: false, activePoints: [], totalPlayers: 0 }
        grouped.set(row.id, entry)
      }
      if (row.user_id !== null) {
        entry.totalPlayers += 1
        if (row.user_id === user?.id) entry.member = true
        if (row.played > 0) entry.activePoints.push(row.points)
      }
    }

    return c.json<CollegeRow[]>(scoreColleges([...grouped.values()]))
  })

  app.post('/colleges/:code/verify/start', async (c) => {
    const user = await requireUser(c)
    const college = await findCollege(c.env, c.req.param('code'))
    const { email } = await c.req.json<{ email?: unknown }>()
    if (typeof email !== 'string' || !isAcademicEmail(email, c.env.ACADEMIC_DOMAINS)) {
      throw new Problem(400, 'Please enter a valid academic email address (e.g. .edu or .ac.in)')
    }

    const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0]! % 900000))
    const expiresAt = Date.now() + VERIFICATION_TTL_MS
    const codeHash = await hashVerificationCode(code, college.id, user.id, expiresAt)

    await c.env.DB.prepare(
      `INSERT INTO college_verifications (user_id, college_id, code_hash, expires_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (user_id, college_id) DO UPDATE SET code_hash = ?3, expires_at = ?4`,
    )
      .bind(user.id, college.id, codeHash, expiresAt)
      .run()

    // Send code and discard raw email immediately.
    await mailer(email.trim(), code, college.name)
    return c.json({ ok: true, expiresAt })
  })

  app.post('/colleges/:code/verify/confirm', async (c) => {
    const user = await requireUser(c)
    const college = await findCollege(c.env, c.req.param('code'))
    const { code } = await c.req.json<{ code?: unknown }>()
    if (typeof code !== 'string' || code.trim() === '') {
      throw new Problem(400, 'Verification code is required')
    }

    const row = await c.env.DB.prepare(
      'SELECT code_hash, expires_at FROM college_verifications WHERE user_id = ? AND college_id = ?',
    )
      .bind(user.id, college.id)
      .first<{ code_hash: string; expires_at: number }>()

    if (!row) {
      throw new Problem(400, 'No pending verification found. Request a new code')
    }

    if (Date.now() > row.expires_at) {
      await c.env.DB.prepare('DELETE FROM college_verifications WHERE user_id = ? AND college_id = ?')
        .bind(user.id, college.id)
        .run()
      throw new Problem(400, 'Verification code has expired. Request a new code')
    }

    const expectedHash = await hashVerificationCode(code.trim(), college.id, user.id, row.expires_at)
    if (expectedHash !== row.code_hash) {
      throw new Problem(403, 'Invalid verification code')
    }

    await c.env.DB.batch([
      c.env.DB.prepare('INSERT OR IGNORE INTO league_members (league_id, user_id) VALUES (?, ?)').bind(college.id, user.id),
      c.env.DB.prepare('DELETE FROM college_verifications WHERE user_id = ? AND college_id = ?').bind(user.id, college.id),
    ])

    return c.json({ ok: true })
  })

  app.post('/colleges/:code/leave', async (c) => {
    const user = await requireUser(c)
    const college = await findCollege(c.env, c.req.param('code'))
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM league_members WHERE league_id = ? AND user_id = ?').bind(college.id, user.id),
      c.env.DB.prepare('DELETE FROM college_verifications WHERE user_id = ? AND college_id = ?').bind(user.id, college.id),
    ])
    return c.json({ ok: true })
  })

  return app
}
