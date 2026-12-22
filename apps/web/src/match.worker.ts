import { handleMatch, type MatchRequest } from '@arena/sandbox'
import { snakeRoyale } from '@arena/snake-royale'

self.onmessage = ({ data }: MessageEvent<MatchRequest>) => {
  handleMatch([snakeRoyale], data, (message) => self.postMessage(message)).catch((error: unknown) => {
    // Thrown outside the promise so the page's worker.onerror hears about it.
    setTimeout(() => {
      throw error
    })
  })
}
