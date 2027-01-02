import { NEW_RATING, reopen } from '@arena/rating'
import { Hono } from 'hono'
import { DAY, gameOf, Problem, type App, type Env } from './env.ts'
import { cleanupDeletedCode } from './players.ts'
import { latestSeason } from './tables.ts'
import type { Round, RoundResults, SnapshotEntrant } from './types.ts'

const SEASON_DAYS = 42

/** Only the ladder runner's plan and upload steps know the token. The step that runs bots does not. */
export const ladder = new Hono<App>()

ladder.use(async (c, next) => {
  const digest = async (text: string) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  const token = c.env.LADDER_TOKEN
  const [given, wanted] = await Promise.all([digest(c.req.header('Authorization') ?? ''), digest(`Bearer ${token}`)])
  // Compares every byte, so the time taken gives nothing away.
  const wrong = given.reduce((sum, byte, i) => sum | (byte ^ wanted[i]!), 0)
  if (!token || wrong !== 0) throw new Problem(401, 'Wrong ladder token')
  await next()
})

interface RoundRow {
  id: number
  game: string
  key: string
  season_id: number
  snapshot: string
  digest: string | null
}
const show = (r: RoundRow): Round => ({
  id: r.id,
  game: r.game,
  key: r.key,
  season: r.season_id,
  done: r.digest !== null,
  entrants: JSON.parse(r.snapshot) as SnapshotEntrant[],
})

/**
 * Opens a round of one game, or returns the one that already has this key. If an earlier round of that game
 * never finished, that one is returned instead, because rounds must be applied in order.
 */
ladder.post('/rounds', async (c) => {
  const { key, game: wanted } = await c.req.json<{ key?: unknown; game?: unknown }>()
  if (typeof key !== 'string' || !/^[\w.-]{1,40}$/.test(key)) throw new Problem(400, 'Bad round key')
  const game = gameOf(c, wanted)
  const find = () =>
    c.env.DB.prepare('SELECT * FROM rounds WHERE game = ?1 AND (key = ?2 OR digest IS NULL) ORDER BY key = ?2 DESC, id LIMIT 1')
      .bind(game, key)
      .first<RoundRow>()
  const existing = await find()
  if (existing) return c.json(show(existing))

  const season = await openSeason(c.env, game)
  const entrants = await takeSnapshot(c.env, game, season)
  // If two runners race, one insert wins and both read the winner back.
  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO rounds (game, key, season_id, snapshot, opened_at) SELECT ?1, ?2, ?3, ?4, ?5
     WHERE NOT EXISTS (SELECT 1 FROM rounds WHERE game = ?1 AND digest IS NULL)`,
  )
    .bind(game, key, season, JSON.stringify(entrants), Date.now())
    .run()
  return c.json(show((await find())!))
})

async function openSeason(env: Env, game: string): Promise<number> {
  const now = Date.now()
  const season = await latestSeason(env, game)
  if (season && now < season.ends_at) return season.id
  const made = await env.DB.prepare('INSERT INTO seasons (game, starts_at, ends_at) VALUES (?, ?, ?) RETURNING id')
    .bind(game, now, now + SEASON_DAYS * DAY)
    .first<{ id: number }>()
  return made!.id
}

async function takeSnapshot(env: Env, game: string, season: number): Promise<SnapshotEntrant[]> {
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.name, u.house, COALESCE(v.id, 0) AS version, COALESCE(v.hash, '') AS hash, r.mu, r.sigma, r.version_id AS rated
     FROM users u
     LEFT JOIN versions v ON v.id = (SELECT MAX(id) FROM versions WHERE user_id = u.id AND game = ?1)
     LEFT JOIN ratings r ON r.user_id = u.id AND r.season_id = ?2
     WHERE u.kind <> 'deleted' AND (v.id IS NOT NULL OR (u.house IS NOT NULL AND u.game = ?1)) ORDER BY u.id`,
  )
    .bind(game, season)
    .all<Omit<SnapshotEntrant, 'placement' | 'mu' | 'sigma'> & { mu: number | null; sigma: number | null; rated: number | null }>()
  return results.map(({ mu, sigma, rated, ...bot }) => {
    const rating = mu === null || sigma === null ? NEW_RATING : { mu, sigma }
    const placement = rated !== bot.version
    return { ...bot, ...(placement ? reopen(rating) : rating), placement }
  })
}

ladder.get('/code/:version{[0-9]+}', async (c) => {
  const version = await c.env.DB.prepare('SELECT user_id, hash FROM versions WHERE id = ?')
    .bind(Number(c.req.param('version')))
    .first<{ user_id: number; hash: string }>()
  const file = version && (await c.env.FILES.get(`code/${version.user_id}/${version.hash}`))
  if (!file) throw new Problem(404, 'No such version')
  return c.body(file.body as unknown as ReadableStream)
})

/** Replays go up one at a time before the results. Sending one twice writes the same file. */
ladder.put('/matches/:id{[0-9]+}', async (c) => {
  await c.env.FILES.put(`replays/${c.req.param('id')}.json`, await c.req.arrayBuffer())
  return c.json({ ok: true })
})

ladder.post('/rounds/:id{[0-9]+}/results', async (c) => {
  const { DB } = c.env
  const id = Number(c.req.param('id'))
  const body = await c.req.json<RoundResults>()
  const find = () => DB.prepare('SELECT game, season_id, digest FROM rounds WHERE id = ?').bind(id).first<{ game: string; season_id: number; digest: string | null }>()
  const round = await find()
  if (!round) throw new Problem(404, 'No such round')
  if (typeof body.digest !== 'string' || body.digest === '') throw new Problem(400, 'The results have no digest')
  if (gameOf(c, body.game) !== round.game) throw new Problem(409, 'These results are for another game. Nothing was changed')

  const clean = async () => {
    try {
      await cleanupDeletedCode(c.env)
    } catch (error) {
      // The round is already committed; leftover versions stay eligible for cleanup on the next upload.
      console.error(error)
    }
  }
  if (round.digest === null) {
    // SQLite unpacks the lists, so the Worker spends almost no CPU however large the round is.
    // The batch is one transaction, and every write checks that the round is still open.
    const open = 'EXISTS (SELECT 1 FROM rounds WHERE id = ?1 AND digest IS NULL)'
    const active = "EXISTS (SELECT 1 FROM users WHERE id = json_extract(value, '$.user') AND kind <> 'deleted')"
    const get = (...names: string[]) => names.map((n) => `json_extract(value, '$.${n}')`).join(', ')
    const now = Date.now()
    const ratings = JSON.stringify(body.ratings)
    await DB.batch([
      DB.prepare(`INSERT INTO matches (id, round_id, turns, void_reason) SELECT json_extract(value, '$.id'), ?1, ${get('turns', 'void_reason')} FROM json_each(?2) WHERE ${open}`)
        .bind(id, JSON.stringify(body.matches)),
      DB.prepare(`INSERT INTO match_players (match_id, seat, user_id, place, rivals) SELECT ${get('match', 'seat', 'user', 'place', 'rivals')} FROM json_each(?2) WHERE ${open}`)
        .bind(id, JSON.stringify(body.players)),
      DB.prepare(
        `INSERT INTO ratings (season_id, user_id, version_id, mu, sigma, points, played, wins)
         SELECT ?3, ${get('user', 'version', 'mu', 'sigma', 'points', 'played', 'wins')} FROM json_each(?2) WHERE ${open} AND ${active}
         ON CONFLICT (season_id, user_id) DO UPDATE SET version_id = excluded.version_id, mu = excluded.mu, sigma = excluded.sigma,
           points = excluded.points, played = played + excluded.played, wins = wins + excluded.wins`,
      ).bind(id, ratings, round.season_id),
      DB.prepare(
        `INSERT INTO history (user_id, season_id, round_id, closed_at, points)
         SELECT json_extract(value, '$.user'), ?3, ?1, ?4, json_extract(value, '$.points') FROM json_each(?2) WHERE ${open} AND ${active}`,
      ).bind(id, ratings, round.season_id, now),
      DB.prepare(
        // Cut here too, because this limit must not depend on what the runner sent. Old runners send no list.
        `INSERT OR IGNORE INTO strikes (user_id, match_id, turn, reason, disqualified)
         SELECT ${get('user', 'match', 'turn')}, substr(json_extract(value, '$.reason'), 1, 200), json_extract(value, '$.disqualified')
         FROM json_each(?2) WHERE ${open} AND ${active}`,
      ).bind(id, JSON.stringify(body.strikes ?? [])),
      DB.prepare('UPDATE rounds SET digest = ?2, closed_at = ?3 WHERE id = ?1 AND digest IS NULL').bind(id, body.digest, now),
    ])
    const after = await find()
    if (after!.digest === body.digest) {
      await clean()
      return c.json({ applied: true })
    }
  }
  const saved = round.digest ?? (await find())!.digest
  if (saved !== body.digest) throw new Problem(409, 'This round already has different results. Nothing was changed')
  await clean()
  return c.json({ applied: false })
})
