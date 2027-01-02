import { hashBot, runMatch, type AnyGame, type MatchReport } from '@arena/engine'
import { createBot, loadQuickJS, SandboxCrash } from './bot.ts'

export interface BotSource {
  name: string
  code: string
}
export interface MatchRequest {
  game: string
  seed: number
  bots: BotSource[]
}
export type Outcome =
  | { status: 'done'; report: MatchReport }
  /** The match does not count. player is the bot that caused it, so the ladder can charge that bot. */
  | { status: 'void'; player: number | null; reason: string }

/** What a worker sends back. "beat" means this player's bot is about to run. */
export type WorkerMessage = { beat: number } | { outcome: Outcome }

/** Runs inside a worker. Use MatchHost to call it from outside, because only the host can stop a stuck bot. */
export async function handleMatch(
  games: readonly AnyGame[],
  request: MatchRequest,
  send: (message: WorkerMessage) => void,
): Promise<void> {
  const game = games.find((g) => g.id === request.game)
  if (!game) throw new Error(`Unknown game ${request.game}`)
  let current: number | null = null
  const beat = (player: number) => {
    current = player
    send({ beat: player })
  }
  const modules = await Promise.all(request.bots.map(() => loadQuickJS()))
  const hashes = await Promise.all(request.bots.map((b) => hashBot(b.code)))
  try {
    const sandboxes = request.bots.map(({ code }, i) => {
      beat(i)
      return createBot(modules[i]!, code, request.seed + Math.imul(i + 1, 0x9e3779b9))
    })
    const report = runMatch(
      game,
      request.seed,
      sandboxes.map((sandbox, i) => ({
        name: request.bots[i]!.name,
        hash: hashes[i]!,
        act(observation) {
          beat(i)
          const reply = sandbox.act(observation)
          return { ...reply, ticks: sandbox.lastTurnTicks }
        },
      })),
    )
    for (const sandbox of sandboxes) sandbox.dispose()
    send({ outcome: { status: 'done', report } })
  } catch (error) {
    if (!(error instanceof SandboxCrash)) throw error
    send({ outcome: { status: 'void', player: current, reason: error.message } })
  }
}
