import { parseArgs } from 'node:util'
import { runLadder } from '@arena/runner/ladder'
import type { Leaderboard } from '../src/types.ts'
import { migrateLocal, openPlatform } from './platform.ts'
import { addSamples } from './samples.ts'

const { values } = parseArgs({ options: { round: { type: 'string', default: new Date().toISOString().slice(0, 10) } } })

migrateLocal()
const { env, request, ladder, close } = await openPlatform(false)
await addSamples(env)
await runLadder(ladder, values.round, console.log)

const { rows } = (await (await request('/api/leaderboard')).json()) as Leaderboard
console.table(rows.map(({ rank, name, points, played, wins }) => ({ rank, name, points, played, wins })))
console.log('Run it again and nothing changes. To play another round: pnpm ladder --round anything-new')
await close()
