import { snakeRoyale, type Area, type Snake, type State } from './rules.ts'

export interface MatchEvent {
  turn: number
  text: string
  alive: number
}

/** One plain sentence about how a snake died. It must also read well when the name is "You". */
export function describeDeath(id: number, death: NonNullable<Snake['death']>, names: readonly string[]): string {
  const who = names[id]!
  const rival = death.by === null ? '' : names[death.by]!
  switch (death.cause) {
    case 'edge':
      return `${who} went over the edge`
    case 'wall':
      return `${who} hit a wall`
    case 'self':
      return `${who} got tangled up`
    case 'body':
      return `${who} ran into ${rival}`
    case 'head':
      return `${who} lost a head-on with ${rival}`
    case 'disqualified':
      return `${who} got disqualified after three strikes`
  }
}

/** One plain sentence for the final outcome of a finished match, or null if still in progress. */
export function describeResult(state: State, names: readonly string[]): string | null {
  const res = snakeRoyale.result(state)
  if (!res) return null
  const winners = res.places.flatMap((place, id) => (place === 1 ? [names[id]!] : []))
  if (winners.length === 1) return `${winners[0]} won`
  return `Tie between ${winners.slice(0, -1).join(', ')} and ${winners.at(-1)}`
}

const sameArea = (a: Area, b: Area) =>
  a.minX === b.minX && a.maxX === b.maxX && a.minY === b.minY && a.maxY === b.maxY

/** Lists the key events of a match in order: falling floor, deaths, and the final result. */
export function matchEvents(states: readonly State[], names: readonly string[]): MatchEvent[] {
  const events: MatchEvent[] = []
  for (let turn = 1; turn < states.length; turn++) {
    const prev = states[turn - 1]!
    const curr = states[turn]!
    const alive = curr.snakes.filter((s) => !s.death).length
    if (!sameArea(prev.safe, curr.safe)) {
      events.push({ turn, text: 'The floor fell', alive })
    }
    curr.snakes.forEach((snake, id) => {
      if (snake.death && snake.death.turn === turn) {
        events.push({ turn, text: describeDeath(id, snake.death, names), alive })
      }
    })
  }
  const end = states.at(-1)
  if (end) {
    const outcome = describeResult(end, names)
    if (outcome) {
      events.push({
        turn: end.turn,
        text: outcome,
        alive: end.snakes.filter((s) => !s.death).length,
      })
    }
  }
  return events
}
