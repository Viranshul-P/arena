import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getPlatformProxy } from 'wrangler'
import type { Env } from '../src/env.ts'
import site from '../src/index.ts'
import type { LadderApi } from '@arena/runner/ladder'

export const root = fileURLToPath(new URL('..', import.meta.url))
export const wrangler = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin/wrangler.js')

/** Settings for local use only. Production sets its own with "wrangler secret put". */
export const LOCAL_VARS = { DEV_LOGIN: 'true', SESSION_SECRET: 'local-only', LADDER_TOKEN: 'local-only' }

/** Where the local database lives. Browser tests point this at an empty folder. */
export const state = process.env.ARENA_STATE ?? join(root, '.wrangler/state')

/** Creates or updates the local database that "pnpm dev" uses. */
export function migrateLocal(): void {
  // Wrangler wants the site's build folder to exist, even though Vite serves the site in development.
  mkdirSync(join(root, '../web/dist'), { recursive: true })
  execFileSync(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'arena', '--local', '--persist-to', state], {
    cwd: root,
    stdio: ['ignore', 'ignore', 'inherit'],
  })
}

const folder = join(root, 'migrations')
export const migrations = readdirSync(folder).sort()

/** Runs one migration on a database in memory. */
export async function migrate(env: Env, file: string): Promise<void> {
  const sql = readFileSync(join(folder, file), 'utf8').replace(/^\s*--.*$/gm, '')
  await env.DB.batch(sql.split(/;\s*$/m).filter((s) => s.trim()).map((s) => env.DB.prepare(s)))
}

/**
 * The real API with a local database. In memory gives tests a fresh one each time.
 * Tests can also choose the app, to add a game, and the migrations, to start from an older database.
 */
export async function openPlatform(inMemory: boolean, { app = site, files = migrations } = {}) {
  const platform = await getPlatformProxy<Env>({
    configPath: join(root, 'wrangler.jsonc'),
    persist: inMemory ? false : { path: join(state, 'v3') },
    remoteBindings: false,
  })
  const env: Env = { ...platform.env, ...LOCAL_VARS }
  if (inMemory) for (const file of files) await migrate(env, file)
  const request = async (path: string, init?: RequestInit) => app.fetch(new Request(`http://localhost${path}`, init), env)
  const ladder: LadderApi = (path, init) =>
    request(path, { ...init, headers: { Authorization: `Bearer ${env.LADDER_TOKEN}` } })
  return { env, request, ladder, close: () => platform.dispose() }
}
