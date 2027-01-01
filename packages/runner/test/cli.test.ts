import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))
const match = (...args: string[]) =>
  execFileSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'starter', 'flood', ...args], {
    cwd: root,
    // Under pnpm test this would move the command to the repository root.
    env: { ...process.env, INIT_CWD: '' },
    encoding: 'utf8',
  })

test('--json prints one object and nothing else', () => {
  for (const games of [1, 3]) {
    const result = JSON.parse(match('--games', String(games), '--seed', '7', '--json'))
    expect(result).toMatchObject({ matches: games, voids: 0, seed: 7 })
    expect(result.averageTurns).toBeGreaterThan(0)
    expect(result.seats.slice(0, 2)).toMatchObject([{ seat: 1, bot: 'Starter' }, { seat: 2 }])
  }
}, 60_000)

test('without --json the output is not JSON', () => {
  expect(match()).toContain('Final hash ')
}, 60_000)
