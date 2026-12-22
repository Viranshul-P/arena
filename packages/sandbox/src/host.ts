import type { MatchRequest, Outcome, WorkerMessage } from './match.ts'

/** The few things a browser Worker and a Node worker thread have in common. */
export interface WorkerPort {
  post(request: MatchRequest): void
  terminate(): void
}
export type OpenWorker = (onMessage: (message: WorkerMessage) => void, onError: (error: unknown) => void) => WorkerPort

/**
 * Real time one bot may use in a whole match. Ticks are the real limit and stop a bot long before this.
 * This only catches slow built-ins that tick rarely, such as searching huge strings.
 */
export const BOT_TIMEOUT_MS = 30_000

/**
 * Every bot gets fresh WebAssembly memory for each match, and engines are slow to give the old memory back.
 * Without this limit a browser tab crashed after about 40 matches. Ending the worker frees it all at once.
 */
const MATCHES_PER_WORKER = 10

/** Runs matches in a worker, one at a time, and replaces the worker if a bot breaks it. */
export class MatchHost {
  private worker: WorkerPort | null = null
  private played = 0
  private queue: Promise<unknown> = Promise.resolve()
  private deliver: (message: WorkerMessage) => void = () => {}
  private fail: (error: unknown) => void = () => {}
  private readonly open: OpenWorker
  private readonly timeoutMs: number

  constructor(open: OpenWorker, timeoutMs = BOT_TIMEOUT_MS) {
    this.open = open
    this.timeoutMs = timeoutMs
  }

  run(request: MatchRequest): Promise<Outcome> {
    const next = this.queue.then(() => this.runNow(request))
    this.queue = next.catch(() => {})
    return next
  }

  close(): void {
    this.worker?.terminate()
    this.worker = null
    this.played = 0
  }

  private async runNow(request: MatchRequest): Promise<Outcome> {
    const used = request.bots.map(() => 0)
    let running: { player: number; since: number } | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const outcome = await new Promise<Outcome>((resolve, reject) => {
        this.fail = reject
        this.deliver = (message) => {
          clearTimeout(timer)
          const now = performance.now()
          if (running) used[running.player]! += now - running.since
          if ('outcome' in message) return resolve(message.outcome)
          const player = message.beat
          running = { player, since: now }
          timer = setTimeout(
            () => resolve({ status: 'void', player, reason: 'The bot stalled, so the match was stopped' }),
            Math.max(0, this.timeoutMs - used[player]!),
          )
        }
        this.worker ??= this.open(
          (message) => this.deliver(message),
          (error) => this.fail(error),
        )
        this.worker.post(request)
      })
      if (outcome.status === 'void' || ++this.played >= MATCHES_PER_WORKER) this.close()
      return outcome
    } catch (error) {
      this.close()
      throw error
    } finally {
      clearTimeout(timer)
    }
  }
}
