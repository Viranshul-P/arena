import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, expect, test } from 'vitest'
import { listBotFiles, runTournament } from '../src/tournament.ts'

const runnerRoot = fileURLToPath(new URL('..', import.meta.url))
const folders: string[] = []

/** Writes a folder of bot files and removes it after the file's tests. */
function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'arena-tournament-'))
  for (const [name, code] of Object.entries(files)) writeFileSync(join(dir, name), code)
  folders.push(dir)
  return dir
}

afterAll(() => {
  for (const dir of folders) rmSync(dir, { recursive: true, force: true })
})

// Tiny valid bots keep the determinism test fast.
const up = `function act() { return 'up' }`
const down = `function act() { return 'down' }`
const left = `function act() { return 'left' }`
const right = `function act() { return 'right' }`
// The same CPU stall the host tests use: the parent's timeout voids the match and names the seat.
const stall = `function act() { for (;;) "a".repeat(5e6).indexOf("b") }`

test('listBotFiles sorts the names and ignores non-JavaScript files', () => {
  const dir = folder({ 'zeta.js': up, 'alpha.js': up, 'middle.js': up, 'notes.txt': 'not a bot' })
  expect(listBotFiles(dir)).toEqual(['alpha.js', 'middle.js', 'zeta.js'])
})

test('the same folder and seed give the same table and the same replays twice', async () => {
  const dir = folder({
    'zeta.js': up,
    'alpha.js': down,
    'middle.js': left,
    'fourth.js': right,
    'ignore.txt': 'not a bot',
  })
  const first = await runTournament({ folder: dir, rounds: 2, seed: 'fixed', save: join(dir, 'replays-a'), width: 2 })
  const second = await runTournament({ folder: dir, rounds: 2, seed: 'fixed', save: join(dir, 'replays-b'), width: 2 })

  // Ids follow the sorted file names, not the order the files were written.
  expect(first.bots.filter((b) => !b.house).map((b) => b.file)).toEqual([
    'alpha.js',
    'fourth.js',
    'middle.js',
    'zeta.js',
  ])
  expect(first.plannedMatches).toBeGreaterThan(0)
  expect(first.voidMatches).toBe(0)
  expect(first.failedMatches).toBe(0)
  expect(first.playedMatches).toBe(first.plannedMatches)
  expect(JSON.stringify(second.table)).toBe(JSON.stringify(first.table))

  const filesA = readdirSync(join(dir, 'replays-a')).sort()
  const filesB = readdirSync(join(dir, 'replays-b')).sort()
  expect(filesB).toEqual(filesA)
  expect(filesA).toHaveLength(first.plannedMatches)
  for (const file of filesA) {
    expect(readFileSync(join(dir, 'replays-b', file))).toEqual(readFileSync(join(dir, 'replays-a', file)))
  }
}, 120_000)

test('fewer than four files are filled up with house bots', async () => {
  const dir = folder({ 'one.js': up, 'two.js': down })
  const result = await runTournament({ folder: dir, rounds: 1, seed: 'padding', width: 2 })

  expect(result.bots).toHaveLength(4)
  expect(result.bots.map((b) => b.house)).toEqual([false, false, true, true])
  // Fillers follow the house-bot order, so the pad is deterministic too.
  expect(result.bots[2]!.name).toBe('Wobble')
  expect(result.bots[3]!.name).toBe('Glutton')
  expect(result.table).toHaveLength(4)
  // With exactly four entrants every match seats all four, so every row has rated matches.
  expect(result.table.every((row) => row.played > 0)).toBe(true)
}, 120_000)

test('a bot that breaks a match does not stop the tournament, and the table reports it', async () => {
  const dir = folder({
    'ok1.js': up,
    'ok2.js': down,
    'ok3.js': left,
    'ok4.js': right,
    'ok5.js': up,
    'ok6.js': down,
    'stall.js': stall,
  })
  const result = await runTournament({ folder: dir, rounds: 1, seed: 'broken', width: 2, hostTimeoutMs: 1000 })

  expect(result.bots).toHaveLength(7)
  expect(result.plannedMatches).toBeGreaterThan(0)
  expect(result.voidMatches).toBeGreaterThan(0)
  // Seven entrants share four seats, so some matches never include the stall bot and finish.
  expect(result.playedMatches).toBeGreaterThan(0)

  const culprit = result.table.find((row) => row.bot === 'stall')
  expect(culprit?.broken).toBeGreaterThan(0)
  // Every void here names its seat, so the broken column accounts for all of them.
  expect(result.table.reduce((sum, row) => sum + row.broken, 0)).toBe(result.voidMatches)
  expect(result.notes.join('\n')).toContain('stall')
  // The table is still complete and ranked.
  expect(result.table.map((row) => row.rank)).toEqual(result.table.map((_, i) => i + 1))
}, 120_000)

function tournamentCli(...args: string[]): string {
  return execFileSync(process.execPath, ['--import', 'tsx', 'src/tournament.ts', ...args], {
    cwd: runnerRoot,
    // Under pnpm test INIT_CWD would move the command to the repository root.
    env: { ...process.env, INIT_CWD: '' },
    encoding: 'utf8',
  })
}

test('the CLI prints a table including file bots and house fillers', () => {
  const dir = folder({ 'one.js': up, 'two.js': down })
  const output = tournamentCli(dir, '--rounds', '1', '--seed', 'cli')
  expect(output).toContain('Tournament:')
  expect(output).toContain('one')
  expect(output).toContain('Wobble')
  expect(output).toContain('points')
}, 60_000)

test('the CLI --help explains the command', () => {
  expect(tournamentCli('--help')).toContain('pnpm tournament <folder>')
}, 60_000)
