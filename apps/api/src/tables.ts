import { Hono } from 'hono'
import { requireUser } from './auth.ts'
import { DAY, gameOf, Problem, type App, type Env } from './env.ts'
import type { Climber, LatestRound, Leaderboard, MatchSummary, Profile, Row, Season } from './types.ts'

const TOP = 100
const AROUND = 5

/** The running season of a game, or its last one until the next begins. */
export function latestSeason(env: Env, game: string): Promise<Season | null> {
  return env.DB.prepare('SELECT id, game, starts_at, ends_at FROM seasons WHERE game = ? ORDER BY id DESC LIMIT 1')
    .bind(game)
    .first<Season>()
}

/** All season numbers of a game, newest first. */
async function seasonNumbers(env: Env, game: string): Promise<number[]> {
  const { results } = await env.DB.prepare('SELECT id FROM seasons WHERE game = ? ORDER BY id DESC').bind(game).all<{ id: number }>()
  return results.map((s) => s.id)
}

/** Adds ranks to rows that are already sorted. Equal points share a rank. */
export function rank(rows: Omit<Row, 'rank'>[]): Row[] {
  const ranked: Row[] = []
  rows.forEach((row, i) => {
    const above = ranked[i - 1]
    ranked.push({ rank: above?.points === row.points ? above.rank : i + 1, ...row })
  })
  return ranked
}

/** The season of a game named in the address, or its latest one. */
async function chosenSeason(env: Env, game: string, wanted: string | undefined): Promise<Season | null> {
  if (wanted === undefined) return latestSeason(env, game)
  // Only whole numbers: SQLite would otherwise happily match "2.0" or " 2" to season 2.
  const season = /^[1-9][0-9]*$/.test(wanted)
    ? await env.DB.prepare('SELECT id, game, starts_at, ends_at FROM seasons WHERE game = ? AND id = ?')
        .bind(game, Number(wanted))
        .first<Season>()
    : null
  if (!season) throw new Problem(404, 'There is no season with that number')
  return season
}

/**
 * The rows just above and below one player, if they are not in the top table. The order is the ladder's own:
 * points, then user id. Every query walks the ratings_by_points index, so none sorts the whole season.
 */
async function around(env: Env, seasonId: number, userId: number): Promise<Row[]> {
  const mine = await env.DB.prepare('SELECT points FROM ratings WHERE season_id = ? AND user_id = ?')
    .bind(seasonId, userId)
    .first<{ points: number }>()
  if (!mine) return []
  const countAbove = (points: number) =>
    env.DB.prepare('SELECT COUNT(*) AS n FROM ratings WHERE season_id = ? AND points > ?').bind(seasonId, points)
  const [higher, tied] = await env.DB.batch<{ n: number }>([
    countAbove(mine.points),
    env.DB.prepare('SELECT COUNT(*) AS n FROM ratings WHERE season_id = ? AND points = ? AND user_id < ?').bind(seasonId, mine.points, userId),
  ])
  // Where the player stands, counting from 0.
  const place = higher!.results[0]!.n + tied!.results[0]!.n
  if (place < TOP) return []

  const row = `SELECT u.login, u.name, u.kind, r.points, r.played, r.wins FROM ratings r JOIN users u ON u.id = r.user_id
    WHERE r.season_id = ?1`
  const [above, rest] = await env.DB.batch<Omit<Row, 'rank'>>([
    env.DB.prepare(`${row} AND r.points >= ?2 AND (r.points > ?2 OR r.user_id < ?3) ORDER BY r.points, r.user_id DESC LIMIT ${AROUND}`)
      .bind(seasonId, mine.points, userId),
    // The player and the five below.
    env.DB.prepare(`${row} AND r.points <= ?2 AND (r.points < ?2 OR r.user_id >= ?3) ORDER BY r.points DESC, r.user_id LIMIT ${AROUND + 1}`)
      .bind(seasonId, mine.points, userId),
  ])
  // Rows that the top table already shows are left out.
  const before = above!.results.slice(0, Math.min(AROUND, place - TOP)).reverse()
  const rows = [...before, ...rest!.results]
  const first = place - before.length
  const firstRank = (await countAbove(rows[0]!.points).first<{ n: number }>())!.n + 1
  const ranked: Row[] = []
  rows.forEach((r, i) => {
    const previous = ranked[i - 1]
    ranked.push({ rank: !previous ? firstRank : previous.points === r.points ? previous.rank : first + i + 1, ...r })
  })
  return ranked
}

/** Monday 00:00 UTC of the week that contains this moment. */
export function monday(now: number): number {
  const daysSinceMonday = (new Date(now).getUTCDay() + 6) % 7
  return Math.floor(now / DAY) * DAY - daysSinceMonday * DAY
}

export const tables = new Hono<App>()

tables.get('/rounds/latest', async (c) => {
  const round = await c.env.DB.prepare(
    `SELECT r.id, r.closed_at AS at FROM rounds r JOIN seasons s ON s.id = r.season_id
     WHERE s.game = ? AND r.closed_at IS NOT NULL ORDER BY r.id DESC LIMIT 1`,
  ).bind(gameOf(c, c.req.query('game'))).first<{ id: number; at: number }>()
  c.header('Cache-Control', 'public, max-age=30')
  if (!round) return c.json<LatestRound>({ round: null })
  const [counts, upsets, longest] = await c.env.DB.batch<unknown>([
    c.env.DB.prepare(
      `SELECT COUNT(DISTINCT m.id) AS matches, COUNT(DISTINCT p.user_id) AS bots
       FROM matches m LEFT JOIN match_players p ON p.match_id = m.id WHERE m.round_id = ?`,
    ).bind(round.id),
    // rivals = total points minus this bot's points. A larger rivals value means a weaker bot.
    // Require a sole win by the strictly weakest bot; rank upsets by the gap to its strongest rival.
    c.env.DB.prepare(
      `SELECT m.id, u.login, u.name, p.rivals - MIN(o.rivals) AS gap
       FROM matches m JOIN match_players p ON p.match_id = m.id
       JOIN users u ON u.id = p.user_id
       JOIN match_players o ON o.match_id = m.id AND o.seat <> p.seat
       WHERE m.round_id = ? AND m.void_reason IS NULL AND p.place = 1
       GROUP BY m.id, p.seat
       HAVING p.rivals > MAX(o.rivals) AND MIN(o.place) > 1
       ORDER BY gap DESC, m.id LIMIT 1`,
    ).bind(round.id),
    c.env.DB.prepare(
      'SELECT id, turns FROM matches WHERE round_id = ? AND void_reason IS NULL ORDER BY turns DESC, id LIMIT 1',
    ).bind(round.id),
  ])
  return c.json<LatestRound>({ round: {
    ...round,
    ...(counts!.results[0] as { bots: number; matches: number }),
    upset: (upsets!.results[0] as NonNullable<LatestRound['round']>['upset'] | undefined) ?? null,
    longest: (longest!.results[0] as NonNullable<LatestRound['round']>['longest'] | undefined) ?? null,
  } })
})

tables.get('/leaderboard', async (c) => {
  const game = gameOf(c, c.req.query('game'))
  const season = await chosenSeason(c.env, game, c.req.query('season'))
  if (!season) return c.json<Leaderboard>({ season: null, seasons: [], updatedAt: null, rows: [] })
  const seasons = await seasonNumbers(c.env, game)
  const [rows, last] = await c.env.DB.batch<unknown>([
    c.env.DB.prepare(
      `SELECT u.login, u.name, u.kind, r.points, r.played, r.wins FROM ratings r JOIN users u ON u.id = r.user_id
       WHERE r.season_id = ? AND u.kind <> 'deleted' ORDER BY r.points DESC, u.id LIMIT ${TOP}`,
    ).bind(season.id),
    c.env.DB.prepare('SELECT MAX(closed_at) AS at FROM rounds WHERE season_id = ?').bind(season.id),
  ])
  c.header('Cache-Control', 'public, max-age=30')
  return c.json<Leaderboard>({
    season,
    seasons,
    updatedAt: (last!.results[0] as { at: number | null }).at,
    rows: rank(rows!.results as Omit<Row, 'rank'>[]),
  })
})

// A separate address, because the ladder above is cached for everyone and this is one player's own.
tables.get('/leaderboard/me', async (c) => {
  const user = await requireUser(c)
  const season = await chosenSeason(c.env, gameOf(c, c.req.query('game')), c.req.query('season'))
  c.header('Cache-Control', 'private, no-store')
  return c.json<Row[]>(season ? await around(c.env, season.id, user.id) : [])
})

tables.get('/climbers', async (c) => {
  const season = await latestSeason(c.env, gameOf(c, c.req.query('game')))
  if (!season) return c.json<Climber[]>([])
  const thisWeek = monday(Date.now())
  const [from, to] = c.req.query('week') === 'last' ? [thisWeek - 7 * DAY, thisWeek] : [thisWeek, Date.now() + 1]
  // Only bots that were already ranked before the week began. Otherwise every newcomer "climbs" from nothing.
  const before = `(SELECT h.points FROM history h WHERE h.user_id = u.id AND h.season_id = ?1 AND h.closed_at < `
  const { results } = await c.env.DB.prepare(
    `SELECT login, name, kind, ending AS points, ending - starting AS climb FROM (
       SELECT u.login, u.name, u.kind,
         ${before} ?2 ORDER BY h.round_id DESC LIMIT 1) AS starting,
         ${before} ?3 ORDER BY h.round_id DESC LIMIT 1) AS ending
       FROM ratings r JOIN users u ON u.id = r.user_id WHERE r.season_id = ?1 AND u.kind NOT IN ('house', 'deleted')
     ) WHERE climb > 0 ORDER BY climb DESC, login LIMIT 20`,
  )
    .bind(season.id, from, to)
    .all<Climber>()
  c.header('Cache-Control', 'public, max-age=30')
  return c.json(results)
})

tables.get('/players/:login', async (c) => {
  const { DB } = c.env
  const game = gameOf(c, c.req.query('game'))
  const user = await DB.prepare("SELECT id, login, name, kind FROM users WHERE login = ? AND kind <> 'deleted'")
    .bind(c.req.param('login'))
    .first<{ id: number } & Pick<Profile, 'login' | 'name' | 'kind'>>()
  if (!user) throw new Problem(404, 'There is no player with that name')
  const season = await latestSeason(c.env, game)
  const seasonId = season?.id ?? 0
  const summary = `SELECT p.match_id AS id, p.place, m.turns, m.void_reason, (
      SELECT json_group_array(json_object('login', u.login, 'name', u.name, 'place', o.place))
      FROM match_players o JOIN users u ON u.id = o.user_id WHERE o.match_id = p.match_id
    ) AS players
    FROM match_players p JOIN matches m ON m.id = p.match_id JOIN rounds r ON r.id = m.round_id
    WHERE p.user_id = ? AND r.game = ?`
  const [standing, versions, history, matches, best] = await DB.batch<unknown>([
    DB.prepare(
      `SELECT points, played, wins, 1 + (SELECT COUNT(*) FROM ratings o WHERE o.season_id = r.season_id AND o.points > r.points) AS rank
       FROM ratings r WHERE season_id = ? AND user_id = ?`,
    ).bind(seasonId, user.id),
    DB.prepare('SELECT COUNT(*) AS n FROM versions WHERE user_id = ? AND game = ?').bind(user.id, game),
    DB.prepare('SELECT closed_at AS at, points FROM history WHERE user_id = ? AND season_id = ? ORDER BY round_id').bind(user.id, seasonId),
    DB.prepare(`${summary} ORDER BY p.match_id DESC LIMIT 12`).bind(user.id, game),
    DB.prepare(`${summary} AND p.place = 1 ORDER BY p.rivals DESC, p.match_id DESC LIMIT 1`).bind(user.id, game),
  ])
  const parse = (rows: unknown[]) =>
    (rows as (Omit<MatchSummary, 'players'> & { players: string })[]).map((m) => ({
      ...m,
      players: JSON.parse(m.players) as MatchSummary['players'],
    }))
  return c.json<Profile>({
    login: user.login,
    name: user.name,
    kind: user.kind,
    season,
    versions: (versions!.results[0] as { n: number }).n,
    standing: (standing!.results[0] as Profile['standing'] | undefined) ?? null,
    history: history!.results as Profile['history'],
    matches: parse(matches!.results),
    bestWin: parse(best!.results)[0] ?? null,
  })
})

tables.get('/matches/:id{[0-9]+}', async (c) => {
  const id = c.req.param('id')
  const [file, deleted] = await Promise.all([
    c.env.FILES.get(`replays/${id}.json`),
    c.env.DB.prepare(
      `SELECT p.seat FROM match_players p JOIN users u ON u.id = p.user_id
       WHERE p.match_id = ? AND u.kind = 'deleted'`,
    )
      .bind(Number(id))
      .all<{ seat: number }>(),
  ])
  if (!file) throw new Problem(404, 'There is no replay for that match')
  if (deleted.results.length === 0) {
    // A replay never changes, so browsers may keep it for good.
    return c.body(file.body as unknown as ReadableStream, 200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=31536000, immutable',
    })
  }
  const replay = (await file.json()) as { bots: { name: string; hash: string }[] }
  for (const { seat } of deleted.results) {
    if (replay.bots[seat]) replay.bots[seat].name = 'Deleted player'
  }
  return c.json(replay, 200, { 'Cache-Control': 'public, max-age=300' })
})
