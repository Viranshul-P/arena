import { parentPort } from 'node:worker_threads'
import { handleMatch, type MatchRequest } from '@arena/sandbox'
import { snakeRoyale } from '@arena/snake-royale'

const port = parentPort!
port.on('message', (request: MatchRequest) => {
  handleMatch([snakeRoyale], request, (message) => port.postMessage(message)).catch((error: unknown) => {
    // Thrown outside the promise so the thread dies and the host hears about it.
    setImmediate(() => {
      throw error
    })
  })
})
