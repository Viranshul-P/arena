import type { AnyGame } from '@arena/engine'
import { houseBots, snakeRoyale } from '@arena/snake-royale'
import { houseBots as territoryBots, territory } from '@arena/territory'

export interface GameEntry {
  rules: AnyGame
  /** Each id is a file in games/<game id>/bots. The first ones fill empty seats. */
  houseBots: readonly { id: string; name: string; about: string }[]
}

/** Every game the sandbox can run. Adding one here also puts it through the shared tests. */
export const games: readonly GameEntry[] = [
  { rules: snakeRoyale, houseBots },
  { rules: territory, houseBots: territoryBots },
]
export const rules: readonly AnyGame[] = games.map((g) => g.rules)
