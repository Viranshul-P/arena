import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { Worker } from 'node:worker_threads'
import { games } from '@arena/games'
import { MatchHost, type BotSource, type OpenWorker } from '@arena/sandbox'

const openWorker: OpenWorker = (onMessage, onError) => {
  // Only the temp folder, which tsx needs, so nothing secret is even in the same thread as a bot.
  const worker = new Worker(new URL('./worker.js', import.meta.url), { env: { TEMP: tmpdir(), TMPDIR: tmpdir() } })
  worker.on('message', onMessage)
  worker.on('error', onError)
  return { post: (request) => worker.postMessage(request), terminate: () => void worker.terminate() }
}

export const createHost = (timeoutMs?: number) => new MatchHost(openWorker, timeoutMs)

/** Reads a bot from games/<game>/bots, such as a house bot or "starter". */
export function loadBot(id: string, game = 'snake-royale'): BotSource {
  const url = new URL(`../../../games/${game}/bots/${id}.js`, import.meta.url)
  const name = games.find((g) => g.rules.id === game)?.houseBots.find((b) => b.id === id)?.name ?? 'Starter'
  return { name, code: readFileSync(url, 'utf8') }
}
