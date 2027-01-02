import { afterAll, expect, test, vi } from 'vitest'
import { MAX_WRONG_ATTEMPTS, hmacSha256, isCollegeEmail, scoreColleges } from '../src/colleges.ts'
import type { Me } from '../src/types.ts'
import { env, get, platform, signIn } from './helpers.ts'

afterAll(() => platform.close())

test('isCollegeEmail strictly matches the college email_domain', () => {
  expect(isCollegeEmail('student@mit.edu', 'mit.edu')).toBe(true)
  expect(isCollegeEmail('student@cs.mit.edu', 'mit.edu')).toBe(true)
  expect(isCollegeEmail('student@stanford.edu', 'mit.edu')).toBe(false)
  expect(isCollegeEmail('user@gmail.com', 'mit.edu')).toBe(false)
  expect(isCollegeEmail('bad @mit.edu', 'mit.edu')).toBe(false)
})

test('scoreColleges averages top 5 active players with minimum 3 active players', () => {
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

test('refuses joining college without proof and refuses non-college domain', async () => {
  const alice = await signIn('alice_c1')
  const directJoin = await alice('/leagues/mit/join', {})
  expect(directJoin.status).toBe(403)

  const badDomain = await alice('/colleges/mit/verify/start', { email: 'alice@gmail.com' })
  expect(badDomain.status).toBe(400)

  const wrongCollege = await alice('/colleges/mit/verify/start', { email: 'alice@stanford.edu' })
  expect(wrongCollege.status).toBe(400)
})

test('enforces 5 wrong attempts max, expired code, and rate limits', async () => {
  const bob = await signIn('bob_c2')
  const spy = vi.spyOn(console, 'info').mockImplementation(() => {})

  const start = await bob('/colleges/mit/verify/start', { email: 'bob@mit.edu' })
  expect(start.status).toBe(200)

  // 1 request per 60s rate limit
  const tooSoon = await bob('/colleges/mit/verify/start', { email: 'bob@mit.edu' })
  expect(tooSoon.status).toBe(429)

  // 5 wrong attempts max
  for (let i = 0; i < MAX_WRONG_ATTEMPTS; i++) {
    const res = await bob('/colleges/mit/verify/confirm', { code: '000000' })
    expect(res.status).toBe(403)
  }
  // Row should be deleted after 5th wrong attempt
  const afterLockout = await bob('/colleges/mit/verify/confirm', { code: '000000' })
  expect(afterLockout.status).toBe(400)

  // Expired code is rejected and deleted
  const bobId = (await get<Me>(bob('/me'))).user!.id
  const mit = await env.DB.prepare("SELECT id FROM leagues WHERE code = 'mit'").first<{ id: number }>()
  const expiredAt = Date.now() - 1000
  const secret = env.COLLEGE_EMAIL_HMAC_SECRET || 'dev-college-hmac-secret'
  const codeHash = await hmacSha256(secret, `code:123456:${mit!.id}:${bobId}:${expiredAt}`)
  const emailHmac = await hmacSha256(secret, `email:${mit!.id}:bob@mit.edu`)
  await env.DB.prepare(
    `INSERT INTO college_verifications (user_id, college_id, code_hash, email_hmac, expires_at, attempts, last_sent_at, hour_window_start, hour_count)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, 1)`,
  )
    .bind(bobId, mit!.id, codeHash, emailHmac, expiredAt, Date.now() - 120_000, Date.now() - 120_000)
    .run()

  const expiredRes = await bob('/colleges/mit/verify/confirm', { code: '123456' })
  expect(expiredRes.status).toBe(400)
  const remaining = await env.DB.prepare('SELECT COUNT(*) AS n FROM college_verifications WHERE user_id = ?')
    .bind(bobId)
    .first<{ n: number }>()
  expect(remaining?.n).toBe(0)

  // 3 requests per hour rate limit
  await env.DB.prepare(
    `INSERT INTO college_verifications (user_id, college_id, code_hash, email_hmac, expires_at, attempts, last_sent_at, hour_window_start, hour_count)
     VALUES (?, ?, 'h', 'e', ?, 0, ?, ?, 3)`,
  )
    .bind(bobId, mit!.id, Date.now() + 60_000, Date.now() - 120_000, Date.now() - 120_000)
    .run()
  const hourlyLimit = await bob('/colleges/mit/verify/start', { email: 'bob@mit.edu' })
  expect(hourlyLimit.status).toBe(429)

  spy.mockRestore()
})

test('one email per account, leaving clears email_hmac, and account deletion cleans up both tables', async () => {
  const carol = await signIn('carol_c3')
  const dave = await signIn('dave_c4')
  let capturedCode = ''
  const spy = vi.spyOn(console, 'info').mockImplementation((msg: unknown) => {
    const match = String(msg).match(/(\d{6})$/)
    if (match) capturedCode = match[1]!
  })

  expect((await carol('/colleges/iitb/verify/start', { email: 'shared@iitb.ac.in' })).status).toBe(200)
  expect((await carol('/colleges/iitb/verify/confirm', { code: capturedCode })).status).toBe(200)

  // Second account cannot verify with the same email
  expect((await dave('/colleges/iitb/verify/start', { email: 'shared@iitb.ac.in' })).status).toBe(200)
  const dup = await dave('/colleges/iitb/verify/confirm', { code: capturedCode })
  expect(dup.status).toBe(409)

  // Carol leaves: membership and email_hmac are removed
  expect((await carol('/colleges/iitb/leave', {})).status).toBe(200)
  const carolId = (await get<Me>(carol('/me'))).user!.id
  const leftCount = await env.DB.prepare('SELECT COUNT(*) AS n FROM league_members WHERE user_id = ?')
    .bind(carolId)
    .first<{ n: number }>()
  expect(leftCount?.n).toBe(0)

  // Now Dave can verify with that email
  await env.DB.prepare('DELETE FROM college_verifications WHERE user_id = ?')
    .bind((await get<Me>(dave('/me'))).user!.id)
    .run()
  expect((await dave('/colleges/iitb/verify/start', { email: 'shared@iitb.ac.in' })).status).toBe(200)
  expect((await dave('/colleges/iitb/verify/confirm', { code: capturedCode })).status).toBe(200)

  // Account deletion removes both pending verifications and membership email_hmac
  expect((await dave('/colleges/stanford/verify/start', { email: 'dave@stanford.edu' })).status).toBe(200)
  const daveId = (await get<Me>(dave('/me'))).user!.id
  expect((await dave('/me/delete', { name: 'dave_c4' })).status).toBe(200)

  const pendingAfterDelete = await env.DB.prepare('SELECT COUNT(*) AS n FROM college_verifications WHERE user_id = ?')
    .bind(daveId)
    .first<{ n: number }>()
  const memberAfterDelete = await env.DB.prepare('SELECT COUNT(*) AS n FROM league_members WHERE user_id = ?')
    .bind(daveId)
    .first<{ n: number }>()
  expect(pendingAfterDelete?.n).toBe(0)
  expect(memberAfterDelete?.n).toBe(0)

  spy.mockRestore()
})

test('fails cleanly in production when no mailer is configured', async () => {
  const eve = await signIn('eve_c5')
  const prevDev = env.DEV_LOGIN
  env.DEV_LOGIN = 'false'
  try {
    const res = await eve('/colleges/mit/verify/start', { email: 'eve@mit.edu' })
    expect(res.status).toBe(503)
  } finally {
    env.DEV_LOGIN = prevDev
  }
})
