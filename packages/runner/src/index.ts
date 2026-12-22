import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { Worker } from 'node:worker_threads'
import { MatchHost, type BotSource, type OpenWorker } from '@arena/sandbox'
import { houseBots, type HouseBotId } from '@arena/snake-royale'

const openWorker: OpenWorker = (onMessage, onError) => {
  // Only the temp folder, which tsx needs, so nothing secret is even in the same thread as a bot.
  const worker = new Worker(new URL('./worker.js', import.meta.url), { env: { TEMP: tmpdir(), TMPDIR: tmpdir() } })
  worker.on('message', onMessage)
  worker.on('error', onError)
  return { post: (request) => worker.postMessage(request), terminate: () => void worker.terminate() }
}

export const createHost = (timeoutMs?: number) => new MatchHost(openWorker, timeoutMs)

export function loadBot(id: HouseBotId | 'starter'): BotSource {
  const url = import.meta.resolve(`@arena/snake-royale/bots/${id}.js`)
  const name = houseBots.find((b) => b.id === id)?.name ?? 'Starter'
  return { name, code: readFileSync(new URL(url), 'utf8') }
}
