import { rules } from '@arena/games'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { auth } from './auth.ts'
import { Problem, type App } from './env.ts'
import { ladder } from './ladder.ts'
import { players } from './players.ts'
import { tables } from './tables.ts'

const smallBody = bodyLimit({
  // 100 KB of code can double in size once it is quoted as JSON.
  maxSize: 250 * 1024,
  onError: (c) => c.json({ error: 'Bots can be at most 100 KB' }, 413),
})

/** The whole API. Tests pass their own list of game ids. Nothing in a request can change the list. */
export function createApp(games: readonly string[] = rules.map((g) => g.id)) {
  const app = new Hono<App>().basePath('/api')

  app.onError((error, c) => {
    if (error instanceof Problem) return c.json({ error: error.message }, error.status)
    if (error instanceof SyntaxError) return c.json({ error: 'That request is not valid JSON' }, 400)
    console.error(error)
    return c.json({ error: 'Something broke on our side. Try again in a minute' }, 500)
  })
  app.notFound((c) => c.json({ error: 'Not found' }, 404))

  app.use(async (c, next) => {
    c.set('games', games)
    if (c.req.path.startsWith('/api/ladder/')) return next()
    // Cookies are sent along with requests made by other sites, so those may not change anything here.
    if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('Sec-Fetch-Site') !== 'same-origin') {
      throw new Problem(403, 'This can only be done from the Arena site')
    }
    return smallBody(c, next)
  })

  app.route('/auth', auth)
  app.route('/ladder', ladder)
  app.route('/', players)
  app.route('/', tables)
  return app
}
