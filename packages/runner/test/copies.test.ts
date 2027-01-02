import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { describeCopies } from '../src/copies.ts'
import { loadBot } from '../src/index.ts'
import type { RoundFile } from '../src/ladder.ts'
import { alsoHungry, disguised, hungry } from './bots.ts'

/** A round of made-up players. */
function round(players: Record<string, string>): RoundFile {
  const entrants = Object.keys(players).map((name, i) => ({
    id: i + 1, name, house: null, version: i + 1, hash: '', mu: 25, sigma: 8, placement: false,
  }))
  return {
    round: { id: 1, game: 'snake-royale', key: 'test', season: 1, done: false, entrants },
    code: Object.fromEntries(Object.values(players).map((code, i) => [i + 1, code])),
  }
}

/** The guide's bot after step 4, put together the way a reader does it. */
function guideBot(): string {
  const guide = readFileSync(new URL('../../../docs/first-bot.md', import.meta.url), 'utf8')
  const snippets = [...guide.matchAll(/```js\r?\n(.*?)```/gs)].map((match) => match[1]!)
  const find = (text: string) => {
    const found = snippets.find((s) => s.includes(text))
    if (!found) throw new Error(`The guide no longer has: ${text}`)
    return found
  }
  const fed = loadBot('starter').code.replace('// const food', 'const food').replace('// safeMoves.sort', 'safeMoves.sort')
  const end = "  return safeMoves[0] ?? 'up'\n"
  expect(fed).toContain(end)
  return fed.replace(end, find('return roomyMoves[0]')) + find('function isRisky') + find('function hasRoom')
}

test('a copy is listed with names, score, lines and code, and the other bot is not', () => {
  const report = describeCopies(round({ Pip: hungry, Mia: alsoHungry, Zed: disguised }))
  expect(report).toContain('Compared 3 bots of round test. Pairs that look alike: 1\n')
  expect(report).toContain('100%  Pip and Zed')
  expect(report).toMatch(/ {2}lines \d+-\d+ of Pip, lines \d+-\d+ of Zed/)
  // The line numbers are those of the players' own files.
  expect(report).toContain('\n       4    const options = [\n')
  expect(report).toContain('\n       5    let ways = [')
  expect(report).not.toContain('Mia')
})

test('players who finished the first bot guide are not reported', () => {
  const report = describeCopies(round({ Ada: guideBot(), Ben: guideBot() }))
  expect(report).toContain('Pairs that look alike: 0')
  expect(report).toContain('Too short to judge, after leaving out public code: Ada, Ben')
})

test('house bots are left out, and using their code is not copying from a player', () => {
  const file = round({ Ada: loadBot('flood').code, Ben: loadBot('flood').code, Surveyor: hungry, Cy: hungry })
  file.round.entrants[2]!.house = 'flood'
  const report = describeCopies(file)
  expect(report).toContain('Compared 3 bots of round test. Pairs that look alike: 0')
  expect(report).not.toContain('Surveyor')
})

test('bots that cannot be read are listed', () => {
  expect(describeCopies(round({ Ada: 'function act( {', Ben: hungry }))).toContain('Could not read: Ada')
})

test('names and code cannot send hidden characters to the terminal', () => {
  const evil = '\u001b[2J\u001b[H\u202e\u0007'
  const trap = hungry.replace('let choice', `/*${evil}*/ let choice`).replace('const options', `/*${evil}*/ const options`)
  const report = describeCopies(round({ [`Pip${evil}`]: trap, [`Zed${evil}\nCould not read`]: trap }))
  expect(report).toContain('Pip?[2J?[H?? and Zed?[2J?[H???Could not read')
  expect(report.replaceAll('\n', '')).not.toMatch(/[\p{Cc}\p{Cf}]/u)
})

test('a bot that twelve players share gives 66 pairs, and only the first 50 are shown', () => {
  const report = describeCopies(round(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`P${i}`, hungry]))))
  expect(report.match(/^100% /gm)).toHaveLength(50)
  expect(report).toContain('And 16 more pairs')
})

test('the command reads round.json without a token and never runs a bot', () => {
  const folder = mkdtempSync(join(tmpdir(), 'arena-copies-'))
  try {
    const trap = `${hungry}\nrequire('node:fs').writeFileSync('ran.txt', '')\nthrow new Error('ran')`
    writeFileSync(join(folder, 'round.json'), JSON.stringify(round({ Pip: trap, Zed: trap })))
    const cli = fileURLToPath(new URL('../src/ladder-cli.ts', import.meta.url))
    const output = execFileSync(process.execPath, ['--import', import.meta.resolve('tsx'), cli, 'copies'], {
      cwd: folder,
      env: { ...process.env, ARENA_LADDER_TOKEN: '' },
      encoding: 'utf8',
    })
    expect(output).toContain('100%  Pip and Zed')
    expect(existsSync(join(folder, 'ran.txt'))).toBe(false)
  } finally {
    rmSync(folder, { recursive: true })
  }
}, 60_000)
