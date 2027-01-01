/** The bots in ../bots. Each file is plain JavaScript that runs in the same sandbox as a player's bot. */
export const houseBots = [
  { id: 'random', name: 'Wobble', about: 'Picks any move that will not kill it right now. No plan at all.' },
  { id: 'greedy', name: 'Glutton', about: 'Always heads for the nearest food, even into a dead end.' },
  { id: 'flood', name: 'Surveyor', about: 'Counts the room each move leaves it, and hunts shorter snakes.' },
  { id: 'hermit', name: 'Hermit', about: 'Stays near the middle, avoids other snakes, and only eats when food is close.' },
] as const

export type HouseBotId = (typeof houseBots)[number]['id']
