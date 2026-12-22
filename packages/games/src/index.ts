import type { AnyGame } from '@arena/engine'
import { houseBots, snakeRoyale } from '@arena/snake-royale'

export interface GameEntry {
  rules: AnyGame
  /** Each id is a file in games/<game id>/bots. The first ones fill empty seats. */
  houseBots: readonly { id: string; name: string; about: string }[]
}

/** Every game the sandbox can run. Adding one here also puts it through the shared tests. */
export const games: readonly GameEntry[] = [{ rules: snakeRoyale, houseBots }]
export const rules: readonly AnyGame[] = games.map((g) => g.rules)
