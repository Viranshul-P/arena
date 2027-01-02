import { Hono } from 'hono'
import { currentUser, devLoginAllowed, requireUser } from './auth.ts'
import { gameOf, Problem, type App, type Ctx, type Env } from './env.ts'
import { latestSeason } from './tables.ts'
import type { CollegeRow } from './types.ts'

export const TOP_N_PLAYERS = 5
export const MIN_ACTIVE_PLAYERS = 3
export const VERIFICATION_TTL_MS = 15 * 60 * 1000
export const RESEND_COOLDOWN_MS = 60 * 1000
export const HOURLY_WINDOW_MS = 60 * 60 * 1000
export const MAX_REQUESTS_PER_HOUR = 3
export const MAX_WRONG_ATTEMPTS = 5

export type Mailer = (to: string, code: string, collegeName: string) => Promise<void>

const consoleMailer: Mailer = async (to, code, collegeName) => {
  console.info(`[dev-mailer] College verification code for ${collegeName} (${to}): ${code}`)
}

/** Checks whether an email address strictly matches the college's email_domain. */
export function isCollegeEmail(email: string, collegeDomain: string): boolean {
  const trimmed = email.trim().toLowerCase()
  const at = trimmed.lastIndexOf('@')
  if (at <= 0 || at === trimmed.length - 1 || /\s/.test(trimmed)) return false
  const domain = trimmed.slice(at + 1)
  const target = collegeDomain.trim().toLowerCase()
  return domain === target || domain.endsWith(`.${target}`)
}

/** Normalizes a college email for deduplication HMAC by stripping any +tag subaddress. */
export function normalizeCollegeEmail(email: string): string {
  const trimmed = email.trim().toLowerCase()
  const at = trimmed.lastIndexOf('@')
  if (at <= 0 || at === trimmed.length - 1) return trimmed
  const local = trimmed.slice(0, at)
  const domain = trimmed.slice(at + 1)
  const plus = local.indexOf('+')
  const baseLocal = plus >= 0 ? local.slice(0, plus) : local
  return `${baseLocal}@${domain}`
}

/** Computes keyed HMAC-SHA256 hex digest using a server secret. */
export async function hmacSha256(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function getHmacSecret(c: Ctx): string {
  const secret = c.env.COLLEGE_EMAIL_HMAC_SECRET || (devLoginAllowed(c) ? 'dev-college-hmac-secret' : '')
  if (!secret) throw new Problem(503, 'College email verification is not configured on this server')
  return secret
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
  const college = await env.DB.prepare(
    "SELECT id, code, name, email_domain FROM leagues WHERE code = ? AND kind = 'college'",
  )
    .bind(code)
    .first<{ id: number; code: string; name: string; email_domain: string | null }>()
  if (!college || !college.email_domain) throw new Problem(404, 'That college league does not exist')
  return { id: college.id, code: college.code, name: college.name, emailDomain: college.email_domain }
}

export function createCollegeRoutes(mailer?: Mailer) {
  const app = new Hono<App>()

  app.get('/colleges/list', async (c) => {
    const { results } = await c.env.DB.prepare(
      "SELECT code, name FROM leagues WHERE kind = 'college' ORDER BY name",
    ).all<{ code: string; name: string }>()
    return c.json(results)
  })

  app.get('/colleges', async (c) => {
    const game = gameOf(c, c.req.query('game'))
    const user = await currentUser(c)
    const season = await latestSeason(c.env, game)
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
    const activeMailer = mailer ?? (devLoginAllowed(c) ? consoleMailer : null)
    if (!activeMailer) {
      throw new Problem(503, 'College email verification is not configured on this server')
    }
    const secret = getHmacSecret(c)
    const college = await findCollege(c.env, c.req.param('code'))
    const { email } = await c.req.json<{ email?: unknown }>()
    if (typeof email !== 'string' || !isCollegeEmail(email, college.emailDomain)) {
      throw new Problem(400, `Please enter a valid @${college.emailDomain} email address`)
    }

    const now = Date.now()
    const existing = await c.env.DB.prepare(
      'SELECT last_sent_at, hour_window_start, hour_count FROM college_verifications WHERE user_id = ? AND college_id = ?',
    )
      .bind(user.id, college.id)
      .first<{ last_sent_at: number; hour_window_start: number; hour_count: number }>()

    let hourWindowStart = now
    let hourCount = 1
    if (existing) {
      if (now - existing.last_sent_at < RESEND_COOLDOWN_MS) {
        throw new Problem(429, 'Please wait 60 seconds before requesting another verification code')
      }
      if (now - existing.hour_window_start < HOURLY_WINDOW_MS) {
        if (existing.hour_count >= MAX_REQUESTS_PER_HOUR) {
          throw new Problem(429, 'Too many verification requests. Please try again in an hour')
        }
        hourWindowStart = existing.hour_window_start
        hourCount = existing.hour_count + 1
      }
    }

    const deliveryEmail = email.trim().toLowerCase()
    const normalizedEmail = normalizeCollegeEmail(deliveryEmail)
    const emailHmac = await hmacSha256(secret, `email:${college.id}:${normalizedEmail}`)

    await c.env.DB.prepare('DELETE FROM college_email_sends WHERE sent_at < ?').bind(now - HOURLY_WINDOW_MS).run()
    const inboxRow = await c.env.DB.prepare(
      'SELECT COUNT(*) AS n FROM college_email_sends WHERE email_hmac = ? AND sent_at >= ?',
    )
      .bind(emailHmac, now - HOURLY_WINDOW_MS)
      .first<{ n: number }>()
    if ((inboxRow?.n ?? 0) >= MAX_REQUESTS_PER_HOUR) {
      throw new Problem(429, 'Too many verification requests for this email. Please try again in an hour')
    }

    const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0]! % 900000))
    const expiresAt = now + VERIFICATION_TTL_MS
    const codeHash = await hmacSha256(secret, `code:${code}:${college.id}:${user.id}:${expiresAt}`)

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO college_verifications (user_id, college_id, code_hash, email_hmac, expires_at, attempts, last_sent_at, hour_window_start, hour_count)
         VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8)
         ON CONFLICT (user_id, college_id) DO UPDATE SET
           code_hash = ?3,
           email_hmac = ?4,
           expires_at = ?5,
           attempts = 0,
           last_sent_at = ?6,
           hour_window_start = ?7,
           hour_count = ?8`,
      ).bind(user.id, college.id, codeHash, emailHmac, expiresAt, now, hourWindowStart, hourCount),
      c.env.DB.prepare('INSERT INTO college_email_sends (email_hmac, sent_at) VALUES (?, ?)').bind(emailHmac, now),
    ])

    // Send code and discard raw email immediately.
    await activeMailer(deliveryEmail, code, college.name)
    return c.json({ ok: true, expiresAt })
  })

  app.post('/colleges/:code/verify/confirm', async (c) => {
    const user = await requireUser(c)
    const secret = getHmacSecret(c)
    const college = await findCollege(c.env, c.req.param('code'))
    const { code } = await c.req.json<{ code?: unknown }>()
    if (typeof code !== 'string' || code.trim() === '') {
      throw new Problem(400, 'Verification code is required')
    }

    const row = await c.env.DB.prepare(
      'SELECT code_hash, email_hmac, expires_at, attempts FROM college_verifications WHERE user_id = ? AND college_id = ?',
    )
      .bind(user.id, college.id)
      .first<{ code_hash: string; email_hmac: string; expires_at: number; attempts: number }>()

    if (!row || row.code_hash === '' || row.expires_at === 0) {
      throw new Problem(400, 'No pending verification found. Request a new code')
    }

    if (Date.now() > row.expires_at) {
      await c.env.DB.prepare(
        "UPDATE college_verifications SET code_hash = '', expires_at = 0 WHERE user_id = ? AND college_id = ?",
      )
        .bind(user.id, college.id)
        .run()
      throw new Problem(400, 'Verification code has expired. Request a new code')
    }

    const expectedHash = await hmacSha256(secret, `code:${code.trim()}:${college.id}:${user.id}:${row.expires_at}`)
    if (expectedHash !== row.code_hash) {
      const nextAttempts = row.attempts + 1
      if (nextAttempts >= MAX_WRONG_ATTEMPTS) {
        await c.env.DB.prepare(
          "UPDATE college_verifications SET code_hash = '', expires_at = 0, attempts = ? WHERE user_id = ? AND college_id = ?",
        )
          .bind(nextAttempts, user.id, college.id)
          .run()
        throw new Problem(403, 'Too many wrong attempts. Request a new verification code')
      }
      await c.env.DB.prepare('UPDATE college_verifications SET attempts = ? WHERE user_id = ? AND college_id = ?')
        .bind(nextAttempts, user.id, college.id)
        .run()
      throw new Problem(403, 'Invalid verification code')
    }

    const existingOwner = await c.env.DB.prepare(
      'SELECT user_id FROM league_members WHERE league_id = ? AND email_hmac = ?',
    )
      .bind(college.id, row.email_hmac)
      .first<{ user_id: number }>()

    if (existingOwner && existingOwner.user_id !== user.id) {
      await c.env.DB.prepare(
        "UPDATE college_verifications SET code_hash = '', expires_at = 0 WHERE user_id = ? AND college_id = ?",
      )
        .bind(user.id, college.id)
        .run()
      throw new Problem(409, 'This email is already verified with another account')
    }

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO league_members (league_id, user_id, email_hmac) VALUES (?1, ?2, ?3)
         ON CONFLICT (league_id, user_id) DO UPDATE SET email_hmac = ?3`,
      ).bind(college.id, user.id, row.email_hmac),
      c.env.DB.prepare(
        "UPDATE college_verifications SET code_hash = '', email_hmac = '', expires_at = 0 WHERE user_id = ? AND college_id = ?",
      ).bind(user.id, college.id),
    ])

    return c.json({ ok: true })
  })

  app.post('/colleges/:code/leave', async (c) => {
    const user = await requireUser(c)
    const college = await findCollege(c.env, c.req.param('code'))
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM league_members WHERE league_id = ? AND user_id = ?').bind(college.id, user.id),
      c.env.DB.prepare(
        "UPDATE college_verifications SET code_hash = '', email_hmac = '', expires_at = 0 WHERE user_id = ? AND college_id = ?",
      ).bind(user.id, college.id),
    ])
    return c.json({ ok: true })
  })

  return app
}
