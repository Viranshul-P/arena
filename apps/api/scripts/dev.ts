import { spawn } from 'node:child_process'
import { LOCAL_VARS, migrateLocal, root, wrangler } from './platform.ts'

migrateLocal()
const vars = Object.entries(LOCAL_VARS).flatMap(([key, value]) => ['--var', `${key}:${value}`])
const child = spawn(process.execPath, [wrangler, 'dev', '--port', '8787', '--log-level', 'warn', ...vars], {
  cwd: root,
  stdio: ['ignore', 'inherit', 'inherit'],
})
child.on('exit', (code) => process.exit(code ?? 0))
