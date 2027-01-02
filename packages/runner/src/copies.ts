/** The report a person reads before deciding whether a bot was copied. It holds players' code, so it stays private. */
import { readFileSync } from 'node:fs'
import { houseBots } from '@arena/snake-royale'
import { compareBots, matchingLines, type Lines } from './compare.ts'
import { loadBot } from './index.ts'
import type { RoundFile } from './ladder.ts'

/** Twenty players with one bot are 190 pairs. Nobody reads more than this. */
const MAX_PAIRS = 50
const MAX_LINES = 8
const MAX_WIDTH = 100

/** Code that everybody is invited to use. Without the guide, two players who finished it would look like copies. */
function publicCode(): string[] {
  const guide = readFileSync(new URL('../../../docs/first-bot.md', import.meta.url), 'utf8')
  const snippets = [...guide.matchAll(/```js\r?\n(.*?)```/gs)].map((match) => match[1]!)
  return [loadBot('starter').code, ...houseBots.map((bot) => loadBot(bot.id).code), ...snippets]
}

/** Names and code come from strangers. Hidden characters in them could move the cursor and rewrite the report. */
const clean = (text: string) => text.replaceAll('\t', '  ').replace(/[\p{Cc}\p{Cf}]/gu, '?').slice(0, MAX_WIDTH)

function excerpt(code: string, [first, last]: Lines): string[] {
  const lines = code.split(/\r\n|[\n\r\u2028\u2029]/).slice(first - 1, last)
  const shown = lines.slice(0, MAX_LINES).map((line, i) => `    ${String(first + i).padStart(4)}  ${clean(line)}`)
  return lines.length > MAX_LINES ? [...shown, `          and ${lines.length - MAX_LINES} more lines`] : shown
}

const size = ([first, last]: Lines) => last - first

/** Compares all players' bots of a round. Reads their code as text and never runs it. */
export function describeCopies({ round, code }: RoundFile): string {
  const players = round.entrants.filter((e) => e.house === null)
  const names = new Map(players.map((e) => [e.id, clean(e.name)]))
  const known = publicCode()
  const { pairs, tooShort, unreadable } = compareBots(players.map(({ id }) => ({ id, code: code[id]! })), known)

  const report = [`Compared ${players.length} bots of round ${clean(round.key)}. Pairs that look alike: ${pairs.length}`]
  if (pairs.length > 0) report.push('Alike is not proof. Read both bots before you decide anything.')
  for (const { a, b, score } of pairs.slice(0, MAX_PAIRS)) {
    const matches = matchingLines(code[a]!, code[b]!, known)
    const longest = matches.reduce((best, next) => (size(next.a) > size(best.a) ? next : best))
    const [one, two] = [names.get(a)!, names.get(b)!]
    report.push('', `${Math.floor(score * 100)}%  ${one} and ${two}`)
    for (const match of matches) report.push(`  lines ${match.a.join('-')} of ${one}, lines ${match.b.join('-')} of ${two}`)
    report.push(`  ${one}:`, ...excerpt(code[a]!, longest.a), `  ${two}:`, ...excerpt(code[b]!, longest.b))
  }
  if (pairs.length > MAX_PAIRS) report.push('', `And ${pairs.length - MAX_PAIRS} more pairs.`)

  const list = (ids: number[]) => ids.map((id) => names.get(id)).join(', ')
  if (tooShort.length > 0) report.push('', `Too short to judge, after leaving out public code: ${list(tooShort)}`)
  if (unreadable.length > 0) report.push('', `Could not read: ${list(unreadable)}`)
  return report.join('\n')
}
