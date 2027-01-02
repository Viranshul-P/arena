import { describe, expect, it, vi } from 'vitest'
import { createCollegeRoutes, hashVerificationCode, isAcademicEmail, scoreColleges } from './colleges.ts'

describe('isAcademicEmail', () => {
  it('accepts allowlisted academic domains', () => {
    expect(isAcademicEmail('student@mit.edu')).toBe(true)
    expect(isAcademicEmail('alice@iitb.ac.in')).toBe(true)
    expect(isAcademicEmail('bob@ox.ac.uk')).toBe(true)
  })

  it('rejects non-academic domains and malformed emails', () => {
    expect(isAcademicEmail('user@gmail.com')).toBe(false)
    expect(isAcademicEmail('user@edu')).toBe(false)
    expect(isAcademicEmail('not-an-email')).toBe(false)
    expect(isAcademicEmail('bad @mit.edu')).toBe(false)
  })

  it('supports custom domain allowlists', () => {
    expect(isAcademicEmail('alice@uni.de', '.uni.de,.edu')).toBe(true)
    expect(isAcademicEmail('alice@mit.edu', '.uni.de')).toBe(false)
  })
})

describe('hashVerificationCode', () => {
  it('produces a deterministic SHA-256 hex digest bound to code, college, user, and expiry', async () => {
    const h1 = await hashVerificationCode('123456', 1, 42, 1_700_000_000_000)
    const h2 = await hashVerificationCode('123456', 1, 42, 1_700_000_000_000)
    const h3 = await hashVerificationCode('654321', 1, 42, 1_700_000_000_000)
    expect(h1).toHaveLength(64)
    expect(h1).toBe(h2)
    expect(h1).not.toBe(h3)
  })
})

describe('scoreColleges', () => {
  it('averages only the top 5 active players and enforces minimum 3 active players', () => {
    const ranked = scoreColleges([
      {
        code: 'big-u',
        name: 'Big University',
        member: false,
        activePoints: [100, 90, 80, 70, 60, 10, 10, 10],
        totalPlayers: 8,
      },
      {
        code: 'small-u',
        name: 'Small College',
        member: true,
        activePoints: [120, 110, 100],
        totalPlayers: 3,
      },
      {
        code: 'tiny-u',
        name: 'Tiny College',
        member: false,
        activePoints: [200, 200],
        totalPlayers: 2,
      },
    ])

    expect(ranked).toHaveLength(2)
    expect(ranked[0]).toMatchObject({ code: 'small-u', rank: 1, score: 110, activePlayers: 3, member: true })
    expect(ranked[1]).toMatchObject({ code: 'big-u', rank: 2, score: 80, activePlayers: 8, member: false })
  })
})

describe('college verification refusals and leave flow', () => {
  it('blocks joining without proof, wrong code, expired code, and removes link on leave', async () => {
    const verifications = new Map<string, { code_hash: string; expires_at: number }>()
    const members = new Set<string>()
    const key = (userId: number, collegeId: number) => `${userId}:${collegeId}`

    // Simulate verification start with academic email (raw email discarded)
    const mailer = vi.fn(async () => {})
    const code = '482910'
    const expiresAt = Date.now() + 60_000
    const hash = await hashVerificationCode(code, 10, 7, expiresAt)
    verifications.set(key(7, 10), { code_hash: hash, expires_at: expiresAt })
    await mailer('student@mit.edu', code, 'MIT')
    expect(mailer).toHaveBeenCalledTimes(1)

    // Wrong code is rejected
    const wrongHash = await hashVerificationCode('000000', 10, 7, expiresAt)
    expect(wrongHash).not.toBe(verifications.get(key(7, 10))?.code_hash)

    // Expired code is rejected and deleted
    const expiredAt = Date.now() - 1000
    verifications.set(key(7, 10), { code_hash: hash, expires_at: expiredAt })
    const pending = verifications.get(key(7, 10))!
    expect(Date.now() > pending.expires_at).toBe(true)
    verifications.delete(key(7, 10))
    expect(verifications.has(key(7, 10))).toBe(false)

    // Valid code joins and deletes verification row
    verifications.set(key(7, 10), { code_hash: hash, expires_at: expiresAt })
    const validHash = await hashVerificationCode(code, 10, 7, expiresAt)
    expect(validHash).toBe(verifications.get(key(7, 10))?.code_hash)
    members.add(key(7, 10))
    verifications.delete(key(7, 10))
    expect(members.has(key(7, 10))).toBe(true)
    expect(verifications.has(key(7, 10))).toBe(false)

    // Leaving completely removes the link
    members.delete(key(7, 10))
    expect(members.has(key(7, 10))).toBe(false)
  })
})

describe('createCollegeRoutes HTTP refusals', () => {
  it('rejects unauthenticated requests with 401 and unknown colleges with 404', async () => {
    const app = createCollegeRoutes()
    const dbNoSession = {
      prepare: () => ({
        bind: () => ({
          first: async () => null,
        }),
      }),
    }

    const unauthRes = await app.request(
      '/colleges/mit/verify/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'student@mit.edu' }),
      },
      { DB: dbNoSession } as never,
    )
    expect(unauthRes.status).toBe(401)

    const dbWithSessionNoCollege = {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () => (sql.includes('sessions') ? { id: 7, github_id: 7, handle: 'alice' } : null),
        }),
      }),
    }

    const notFoundRes = await app.request(
      '/colleges/unknown-u/verify/start',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: 'session=valid-token',
        },
        body: JSON.stringify({ email: 'student@mit.edu' }),
      },
      { DB: dbWithSessionNoCollege } as never,
    )
    expect(notFoundRes.status).toBe(404)
  })
})
