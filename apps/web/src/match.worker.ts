import { handleMatch, type MatchRequest } from '@arena/sandbox'
import { rules } from '@arena/games'

self.onmessage = ({ data }: MessageEvent<MatchRequest>) => {
  handleMatch(rules, data, (message) => self.postMessage(message)).catch((error: unknown) => {
    // Thrown outside the promise so the page's worker.onerror hears about it.
    setTimeout(() => {
      throw error
    })
  })
}
