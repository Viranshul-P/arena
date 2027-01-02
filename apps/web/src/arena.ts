import { parseReplay, playReplay, type MatchReport, type Replay } from '@arena/engine'
import { MatchHost, type BotSource } from '@arena/sandbox'
import { houseBots, snakeRoyale, type Direction, type HouseBotId, type State } from '@arena/snake-royale'
import flood from '@arena/snake-royale/bots/flood.js?raw'
import greedy from '@arena/snake-royale/bots/greedy.js?raw'
import hermit from '@arena/snake-royale/bots/hermit.js?raw'
import random from '@arena/snake-royale/bots/random.js?raw'
import { api } from './api.ts'

const code: Record<HouseBotId, string> = { random, greedy, flood, hermit }
export const houseBot = (id: HouseBotId): BotSource => ({ name: houseBots.find((b) => b.id === id)!.name, code: code[id] })

const host = new MatchHost((onMessage, onError) => {
  const worker = new Worker(new URL('./match.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data }) => onMessage(data)
  worker.onerror = (event) => onError(new Error(event.message || 'The match worker failed to start'))
  return { post: (request) => worker.postMessage(request), terminate: () => worker.terminate() }
})

/** Fetches the public replay of a ranked match. */
export async function fetchMatch(id: number | string): Promise<Match> {
  const replay = await api<Replay>(`/matches/${id}`)
  return openReplay(parseReplay(JSON.stringify(replay), snakeRoyale))
}

export const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]!

export interface Match {
  states: State[]
  names: string[]
  replay: Replay
  strikes: MatchReport['strikes']
  ticks: MatchReport['ticks']
  logs: MatchReport['logs']
}

export function openReplay(replay: Replay): Match {
  const states = playReplay(snakeRoyale, replay as Replay<Direction>)
  return { states, names: replay.bots.map((b) => b.name), replay, strikes: [], logs: [], ticks: [] }
}

/** Runs a match in the sandbox worker. Throws an Error with a readable message if it was void. */
export async function runMatch(seed: number, bots: BotSource[]): Promise<Match> {
  const outcome = await host.run({ game: snakeRoyale.id, seed, bots })
  if (outcome.status === 'void') {
    const who = outcome.player === null ? 'A bot' : bots[outcome.player]!.name
    throw new Error(`Match stopped because of ${who}. ${outcome.reason}.`)
  }
  const { replay, strikes, logs, ticks } = outcome.report
  return { ...openReplay(replay), strikes, logs, ticks }
}
