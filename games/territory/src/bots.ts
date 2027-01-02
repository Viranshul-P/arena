/** The bots in ../bots. Each file is plain JavaScript that runs in the same sandbox as a player's bot. */
export const houseBots = [
  { id: 'wander', name: 'Wander', about: 'Picks any safe move, and remembers to go home when its trail gets long.' },
  { id: 'boxer', name: 'Boxer', about: 'Claims small squares, and only when nobody can reach its trail in time.' },
  { id: 'hunter', name: 'Hunter', about: 'Runs for any trail that is close enough to cut. Claims land while it waits.' },
] as const

export type HouseBotId = (typeof houseBots)[number]['id']
