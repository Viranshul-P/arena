export interface Result {
  /** Finishing place of each player, 1 is best. Equal numbers are a tie. */
  places: number[]
}

/**
 * A game plugin. Every method must be pure and deterministic: the same inputs always give the same
 * output, on every machine. State must be plain JSON that holds integers only.
 */
export interface Game<State, Action, Observation> {
  id: string
  /** Bump this whenever a rule changes. Old replays only play back on the version that made them. */
  version: string
  players: number
  /**
   * Only for a game where the seed alone cannot rebuild a match later, such as one that picks from a list
   * which grows. Chooses that value for a new match. The replay records it.
   */
  setup?(seed: number): string
  /**
   * setup is the value the replay recorded, or undefined if it has none. It can come from a file a stranger
   * wrote, so throw a readable Error for any value the game does not know.
   */
  init(seed: number, setup?: string): State
  /** What this player's bot sees, or null when the player is out and has no move to make. */
  observe(state: State, player: number): Observation | null
  /** Returns the action if a bot may play it, or null if it is not a move at all. */
  validate(state: State, player: number, action: unknown): Action | null
  /** The safe move played for a bot that crashed, ran too long or returned nonsense. */
  fallback(state: State, player: number): Action
  /** Returns the next state without changing this one. A null action from a living player disqualifies it. */
  step(state: State, actions: (Action | null)[]): State
  /** Final places, or null while the match is still going. */
  result(state: State): Result | null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a registry holds games of any shape
export type AnyGame = Game<any, any, any>
