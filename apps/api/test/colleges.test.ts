import { afterAll, expect, test, vi } from 'vitest'
import { MAX_WRONG_ATTEMPTS, hmacSha256, isCollegeEmail, normalizeCollegeEmail, scoreColleges } from '../src/colleges.ts'
import type { Me } from '../src/types.ts'
import { env, get, platform, signIn } from './helpers.ts'

afterAll(() => platform.close())

test('normalizeCollegeEmail strips plus subaddresses and lowercases', () => {
  expect(normalizeCollegeEmail('Y+2@MIT.EDU')).toBe('y@mit.edu')
  expect(normalizeCollegeEmail('alice+tag+more@iitb.ac.in')).toBe('alice@iitb.ac.in')
  expect(normalizeCollegeEmail('bob@mit.edu')).toBe('bob@mit.edu')
})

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
  const alice = await signIn('alice-c1')
  const directJoin = await alice('/leagues/mit/join', {})
  expect(directJoin.status).toBe(403)

  const badDomain = await alice('/colleges/mit/verify/start', { email: 'alice@gmail.com' })
  expect(badDomain.status).toBe(400)

  const wrongCollege = await alice('/colleges/mit/verify/start', { email: 'alice@stanford.edu' })
  expect(wrongCollege.status).toBe(400)
})

test('enforces 5 wrong attempts max, expired code, and rate limits without resetting counters', async () => {
  const bob = await signIn('bob-c2')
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
  // Code should be invalidated after 5th wrong attempt, while row & rate limits remain
  const afterLockout = await bob('/colleges/mit/verify/confirm', { code: '000000' })
  expect(afterLockout.status).toBe(400)
  const cooldownStillActive = await bob('/colleges/mit/verify/start', { email: 'bob@mit.edu' })
  expect(cooldownStillActive.status).toBe(429)

  // Expired code is rejected and invalidated while preserving rate-limit counters
  const bobId = (await get<Me>(bob('/me'))).user!.id
  const mit = await env.DB.prepare("SELECT id FROM leagues WHERE code = 'mit'").first<{ id: number }>()
  const expiredAt = Date.now() - 1000
  const secret = env.COLLEGE_EMAIL_HMAC_SECRET || 'dev-college-hmac-secret'
  const codeHash = await hmacSha256(secret, `code:123456:${mit!.id}:${bobId}:${expiredAt}`)
  const emailHmac = await hmacSha256(secret, `email:${mit!.id}:bob@mit.edu`)
  await env.DB.prepare(
    `UPDATE college_verifications
     SET code_hash = ?, email_hmac = ?, expires_at = ?, attempts = 0, last_sent_at = ?, hour_window_start = ?, hour_count = 2
     WHERE user_id = ? AND college_id = ?`,
  )
    .bind(codeHash, emailHmac, expiredAt, Date.now() - 120_000, Date.now() - 120_000, bobId, mit!.id)
    .run()

  const expiredRes = await bob('/colleges/mit/verify/confirm', { code: '123456' })
  expect(expiredRes.status).toBe(400)
  const rowAfterExpiry = await env.DB.prepare(
    'SELECT code_hash, hour_count FROM college_verifications WHERE user_id = ? AND college_id = ?',
  )
    .bind(bobId, mit!.id)
    .first<{ code_hash: string; hour_count: number }>()
  expect(rowAfterExpiry?.code_hash).toBe('')
  expect(rowAfterExpiry?.hour_count).toBe(2)

  // 3rd request in the hour succeeds, 4th request is refused with 429
  expect((await bob('/colleges/mit/verify/start', { email: 'bob@mit.edu' })).status).toBe(200)
  await env.DB.prepare('UPDATE college_verifications SET last_sent_at = ? WHERE user_id = ? AND college_id = ?')
    .bind(Date.now() - 120_000, bobId, mit!.id)
    .run()
  const fourthInHour = await bob('/colleges/mit/verify/start', { email: 'bob@mit.edu' })
  expect(fourthInHour.status).toBe(429)

  spy.mockRestore()
})

test('one email per account (including +subaddress), leaving preserves rate limits, and account deletion cleans up', async () => {
  const carol = await signIn('carol-c3')
  const dave = await signIn('dave-c4')
  let capturedCode = ''
  const spy = vi.spyOn(console, 'info').mockImplementation((msg: unknown) => {
    const match = String(msg).match(/(\d{6})$/)
    if (match) capturedCode = match[1]!
  })

  expect((await carol('/colleges/iitb/verify/start', { email: 'shared@iitb.ac.in' })).status).toBe(200)
  expect((await carol('/colleges/iitb/verify/confirm', { code: capturedCode })).status).toBe(200)

  // Second account cannot verify with the same email using a +tag alias
  expect((await dave('/colleges/iitb/verify/start', { email: 'shared+2@iitb.ac.in' })).status).toBe(200)
  const dup = await dave('/colleges/iitb/verify/confirm', { code: capturedCode })
  expect(dup.status).toBe(409)

  // Carol leaves: membership and email_hmac are removed, verification row stays for rate limits
  expect((await carol('/colleges/iitb/leave', {})).status).toBe(200)
  const carolId = (await get<Me>(carol('/me'))).user!.id
  const leftCount = await env.DB.prepare('SELECT COUNT(*) AS n FROM league_members WHERE user_id = ?')
    .bind(carolId)
    .first<{ n: number }>()
  expect(leftCount?.n).toBe(0)
  const carolVerif = await env.DB.prepare('SELECT email_hmac FROM college_verifications WHERE user_id = ?')
    .bind(carolId)
    .first<{ email_hmac: string }>()
  expect(carolVerif?.email_hmac).toBe('')
  const carolCooldown = await carol('/colleges/iitb/verify/start', { email: 'shared@iitb.ac.in' })
  expect(carolCooldown.status).toBe(429)

  // Now Dave can verify with that email
  const daveId = (await get<Me>(dave('/me'))).user!.id
  await env.DB.prepare('DELETE FROM college_verifications WHERE user_id = ?').bind(daveId).run()
  expect((await dave('/colleges/iitb/verify/start', { email: 'shared@iitb.ac.in' })).status).toBe(200)
  expect((await dave('/colleges/iitb/verify/confirm', { code: capturedCode })).status).toBe(200)
  const daveVerifAfterConfirm = await env.DB.prepare('SELECT email_hmac FROM college_verifications WHERE user_id = ?')
    .bind(daveId)
    .first<{ email_hmac: string }>()
  expect(daveVerifAfterConfirm?.email_hmac).toBe('')

  // Account deletion removes both pending verifications and membership email_hmac
  expect((await dave('/colleges/stanford/verify/start', { email: 'dave@stanford.edu' })).status).toBe(200)
  expect((await dave('/me/delete', { name: 'dave-c4' })).status).toBe(200)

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

test('prevents flooding one inbox across multiple accounts even if accounts switch addresses', async () => {
  const spy = vi.spyOn(console, 'info').mockImplementation(() => {})
  const u1 = await signIn('flood-1')
  const u2 = await signIn('flood-2')
  const u3 = await signIn('flood-3')
  const u4 = await signIn('flood-4')

  expect((await u1('/colleges/mit/verify/start', { email: 'victim@mit.edu' })).status).toBe(200)
  expect((await u2('/colleges/mit/verify/start', { email: 'victim@mit.edu' })).status).toBe(200)
  expect((await u3('/colleges/mit/verify/start', { email: 'victim@mit.edu' })).status).toBe(200)

  // Accounts switch to another address after cooldown; victim@mit.edu send history must still remain
  await env.DB.prepare('UPDATE college_verifications SET last_sent_at = ?').bind(Date.now() - 120_000).run()
  expect((await u1('/colleges/mit/verify/start', { email: 'other1@mit.edu' })).status).toBe(200)
  expect((await u2('/colleges/mit/verify/start', { email: 'other2@mit.edu' })).status).toBe(200)
  expect((await u3('/colleges/mit/verify/start', { email: 'other3@mit.edu' })).status).toBe(200)

  expect((await u4('/colleges/mit/verify/start', { email: 'victim@mit.edu' })).status).toBe(429)
  spy.mockRestore()
})

test('fails cleanly in production when no mailer is configured', async () => {
  const eve = await signIn('eve-c5')
  const prevDev = env.DEV_LOGIN
  env.DEV_LOGIN = 'false'
  try {
    const res = await eve('/colleges/mit/verify/start', { email: 'eve@mit.edu' })
    expect(res.status).toBe(503)
  } finally {
    env.DEV_LOGIN = prevDev
  }
})
