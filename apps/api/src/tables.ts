import { Hono } from 'hono'
import { DAY, GAME, Problem, type App, type Env } from './env.ts'
import type { Climber, Leaderboard, MatchSummary, Profile, Row, Season } from './types.ts'

const TOP = 100

/** The running season, or the last one until the next begins. */
export function latestSeason(env: Env): Promise<Season | null> {
  return env.DB.prepare('SELECT id, game, starts_at, ends_at FROM seasons WHERE game = ? ORDER BY id DESC LIMIT 1')
    .bind(GAME)
    .first<Season>()
}

/** All season numbers, newest first. */
async function seasonNumbers(env: Env): Promise<number[]> {
  const { results } = await env.DB.prepare('SELECT id FROM seasons WHERE game = ? ORDER BY id DESC').bind(GAME).all<{ id: number }>()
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

/** Monday 00:00 UTC of the week that contains this moment. */
export function monday(now: number): number {
  const daysSinceMonday = (new Date(now).getUTCDay() + 6) % 7
  return Math.floor(now / DAY) * DAY - daysSinceMonday * DAY
}

export const tables = new Hono<App>()

tables.get('/leaderboard', async (c) => {
  const wanted = c.req.query('season')
  let season: Season | null
  if (wanted === undefined) {
    season = await latestSeason(c.env)
  } else {
    // Only whole numbers: SQLite would otherwise happily match "2.0" or " 2" to season 2.
    season = /^[1-9][0-9]*$/.test(wanted)
      ? await c.env.DB.prepare('SELECT id, game, starts_at, ends_at FROM seasons WHERE game = ? AND id = ?')
          .bind(GAME, Number(wanted))
          .first<Season>()
      : null
    if (!season) throw new Problem(404, 'There is no season with that number')
  }
  if (!season) return c.json<Leaderboard>({ season: null, seasons: [], updatedAt: null, rows: [] })
  const seasons = await seasonNumbers(c.env)
  const [rows, last] = await c.env.DB.batch<unknown>([
    c.env.DB.prepare(
      `SELECT u.login, u.name, u.kind, r.points, r.played, r.wins FROM ratings r JOIN users u ON u.id = r.user_id
       WHERE r.season_id = ? ORDER BY r.points DESC, u.id LIMIT ${TOP}`,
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

tables.get('/climbers', async (c) => {
  const season = await latestSeason(c.env)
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
       FROM ratings r JOIN users u ON u.id = r.user_id WHERE r.season_id = ?1 AND u.kind <> 'house'
     ) WHERE climb > 0 ORDER BY climb DESC, login LIMIT 20`,
  )
    .bind(season.id, from, to)
    .all<Climber>()
  c.header('Cache-Control', 'public, max-age=30')
  return c.json(results)
})

tables.get('/players/:login', async (c) => {
  const { DB } = c.env
  const user = await DB.prepare('SELECT id, login, name, kind FROM users WHERE login = ?')
    .bind(c.req.param('login'))
    .first<{ id: number } & Pick<Profile, 'login' | 'name' | 'kind'>>()
  if (!user) throw new Problem(404, 'There is no player with that name')
  const season = await latestSeason(c.env)
  const seasonId = season?.id ?? 0
  const summary = `SELECT p.match_id AS id, p.place, m.turns, m.void_reason, (
      SELECT json_group_array(json_object('login', u.login, 'name', u.name, 'place', o.place))
      FROM match_players o JOIN users u ON u.id = o.user_id WHERE o.match_id = p.match_id
    ) AS players
    FROM match_players p JOIN matches m ON m.id = p.match_id`
  const [standing, versions, history, matches, best] = await DB.batch<unknown>([
    DB.prepare(
      `SELECT points, played, wins, 1 + (SELECT COUNT(*) FROM ratings o WHERE o.season_id = r.season_id AND o.points > r.points) AS rank
       FROM ratings r WHERE season_id = ? AND user_id = ?`,
    ).bind(seasonId, user.id),
    DB.prepare('SELECT COUNT(*) AS n FROM versions WHERE user_id = ? AND game = ?').bind(user.id, GAME),
    DB.prepare('SELECT closed_at AS at, points FROM history WHERE user_id = ? AND season_id = ? ORDER BY round_id').bind(user.id, seasonId),
    DB.prepare(`${summary} WHERE p.user_id = ? ORDER BY p.match_id DESC LIMIT 12`).bind(user.id),
    DB.prepare(`${summary} WHERE p.user_id = ? AND p.place = 1 ORDER BY p.rivals DESC, p.match_id DESC LIMIT 1`).bind(user.id),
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
  const file = await c.env.FILES.get(`replays/${c.req.param('id')}.json`)
  if (!file) throw new Problem(404, 'There is no replay for that match')
  // A replay never changes, so browsers may keep it for good.
  return c.body(file.body as unknown as ReadableStream, 200, {
    'Content-Type': 'application/json',
    'Cache-Control': 'public, max-age=31536000, immutable',
  })
})
