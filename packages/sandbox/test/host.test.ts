import { expect, test } from 'vitest'
import { MatchHost, type WorkerMessage } from '../src/index.ts'

test('the worker is replaced every 10 matches, which is what frees its memory', async () => {
  let opened = 0
  let open = 0
  const host = new MatchHost((onMessage) => {
    opened++
    open++
    const done = { outcome: { status: 'done', report: {} } } as WorkerMessage
    return { post: () => queueMicrotask(() => onMessage(done)), terminate: () => open-- }
  })
  const request = { game: 'any', seed: 1, bots: [] }
  // Asked for all at once, like "Run 20" does. A replaced worker must not lose the matches still waiting.
  await Promise.all(Array.from({ length: 25 }, () => host.run(request)))
  expect([opened, open]).toEqual([3, 1])
  host.close()
  expect(open).toBe(0)
})
