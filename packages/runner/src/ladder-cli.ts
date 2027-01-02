import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { describeCopies } from './copies.ts'
import { planLadder, playLadder, runLadder, uploadLadder, type LadderApi, type RoundFile } from './ladder.ts'

const HELP = `Usage: tsx src/ladder-cli.ts <run|plan|play|upload|copies> [--url https://...] [--round 2026-12-31]

  run     all three steps on a machine you control
  plan    writes round.json      needs ARENA_LADDER_TOKEN
  play    writes results.json    must NOT have ARENA_LADDER_TOKEN
  upload  sends results.json     needs ARENA_LADDER_TOKEN
  copies  reads round.json       lists bots that look copied, runs none of them

The round name defaults to today's date, so running twice on one day cannot count twice.`

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { url: { type: 'string' }, round: { type: 'string', default: new Date().toISOString().slice(0, 10) } },
})
const [command] = positionals
const token = process.env.ARENA_LADDER_TOKEN
const load = <T>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T

if (command === 'play') {
  if (token) throw new Error('Do not give the play step a token. It runs code written by strangers')
  const file = load<RoundFile>('round.json')
  writeFileSync('results.json', JSON.stringify({ key: file.round.key, outcomes: await playLadder(file) }))
} else if (command === 'copies') {
  console.log(describeCopies(load<RoundFile>('round.json')))
} else if (command === 'plan' || command === 'upload' || command === 'run') {
  if (!values.url || !token) throw new Error('This step needs --url and ARENA_LADDER_TOKEN')
  const api: LadderApi = (path, init) =>
    fetch(new URL(path, values.url), { ...init, headers: { Authorization: `Bearer ${token}` } })
  if (command === 'run') {
    await runLadder(api, values.round, console.log)
  } else if (command === 'plan') {
    writeFileSync('round.json', JSON.stringify(await planLadder(api, values.round)))
  } else {
    const { key, outcomes } = load<{ key: string; outcomes: Parameters<typeof uploadLadder>[2] }>('results.json')
    console.log(JSON.stringify(await uploadLadder(api, key, outcomes)))
  }
} else {
  console.log(HELP)
  process.exit(1)
}
