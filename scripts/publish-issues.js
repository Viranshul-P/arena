// Creates the issues in docs/issues on GitHub with the gh command. For maintainers.
//   node scripts/publish-issues.js                               shows what would happen
//   node scripts/publish-issues.js --repo owner/name --publish   does it
// Safe to run again: labels are updated, and an issue whose title already exists is left alone.
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const folder = new URL('../docs/issues/', import.meta.url)
const LABELS = {
  'good first issue': ['7057ff', 'A good place to start'],
  easy: ['c2e0c6', '1 to 3 hours, one or two files'],
  medium: ['fbca04', 'Half a day to a day, with tests'],
  hard: ['d93f0b', 'Several days. Post your plan first'],
  'area: game': ['1d76db', 'Rules, maps, renderers and house bots'],
  'area: web': ['1d76db', 'The site'],
  'area: api': ['1d76db', 'Server and database'],
  'area: engine': ['1d76db', 'Turn loop, hashes and replays'],
  'area: sandbox': ['1d76db', 'Running bots safely'],
  'area: runner': ['1d76db', 'Command line and ranked rounds'],
  'area: docs': ['1d76db', 'Guides and translations'],
  'maintainers-only': ['b60205', 'Cannot be claimed with /take'],
  bug: ['d73a4a', 'Something is broken'],
  idea: ['a2eeef', 'Not planned yet'],
}

export function readIssues() {
  return readdirSync(folder)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((file) => {
      const [, head, body] = readFileSync(new URL(file, folder), 'utf8').match(/^---\r?\n([^]*?)\r?\n---\r?\n([^]*)$/)
      const field = (name) => head.match(new RegExp(`^${name}: (.*)$`, 'm'))[1].trim()
      const labels = field('labels').split(', ')
      const unknown = labels.find((label) => !LABELS[label])
      if (unknown) throw new Error(`${file}: unknown label "${unknown}"`)
      return { file, title: field('title'), labels, body: body.trim() }
    })
}

/** gh(args, input) runs one gh command and returns what it printed. */
export async function publish(repo, gh, pause = 1500) {
  const full = (body) => body.replaceAll('](../blob/', `](https://github.com/${repo}/blob/`)
  const [start, ...issues] = readIssues()
  for (const [name, [color, description]] of Object.entries(LABELS)) {
    gh(['label', 'create', name, '--repo', repo, '--color', color, '--description', description, '--force'])
  }
  const existing = JSON.parse(gh(['issue', 'list', '--repo', repo, '--state', 'all', '--limit', '1000', '--json', 'number,title']))
  const numbers = new Map(existing.map((i) => [i.title, i.number]))
  const create = async ({ title, labels }, body) => {
    const url = gh(['issue', 'create', '--repo', repo, '--title', title, '--label', labels.join(','), '--body-file', '-'], body).trim()
    numbers.set(title, Number(url.split('/').at(-1)))
    console.log(url)
    // GitHub blocks accounts for a while when they create many things quickly.
    await sleep(pause)
  }
  for (const issue of issues) if (!numbers.has(issue.title)) await create(issue, full(issue.body))

  const section = (level) =>
    `## ${level[0].toUpperCase()}${level.slice(1)}\n\n` +
    issues.filter((i) => i.labels.includes(level)).map((i) => `- #${numbers.get(i.title)}`).join('\n')
  // GitHub shows the title and state next to a number that stands alone in a list.
  const index = full(start.body).replace('<!-- issues -->', ['easy', 'medium', 'hard'].map(section).join('\n\n'))
  if (numbers.has(start.title)) gh(['issue', 'edit', String(numbers.get(start.title)), '--repo', repo, '--body-file', '-'], index)
  else {
    await create(start, index)
    gh(['issue', 'pin', String(numbers.get(start.title)), '--repo', repo])
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { repo: { type: 'string' }, publish: { type: 'boolean', default: false } } })
  if (values.publish) {
    if (!values.repo) throw new Error('Say where: --repo owner/name')
    await publish(values.repo, (args, input) => execFileSync('gh', args, { input, encoding: 'utf8' }))
  } else {
    for (const { title, labels } of readIssues()) console.log(`${title}  [${labels.join(', ')}]`)
    console.log('\nNothing was created. Add --repo owner/name --publish to do it.')
  }
}
