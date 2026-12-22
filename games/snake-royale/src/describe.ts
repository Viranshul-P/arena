import type { Snake } from './rules.ts'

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
