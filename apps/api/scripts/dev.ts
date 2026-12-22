import { spawn } from 'node:child_process'
import { LOCAL_VARS, migrateLocal, root, state, wrangler } from './platform.ts'

const port = process.env.ARENA_API_PORT ?? '8787'
migrateLocal()
const vars = Object.entries(LOCAL_VARS).flatMap(([key, value]) => ['--var', `${key}:${value}`])
const child = spawn(process.execPath, [wrangler, 'dev', '--port', port, '--persist-to', state, '--log-level', 'warn', ...vars], {
  cwd: root,
  stdio: ['ignore', 'inherit', 'inherit'],
})
child.on('exit', (code) => process.exit(code ?? 0))
