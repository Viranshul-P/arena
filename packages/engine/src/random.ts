/** Seeded generator state. It lives inside the game state, so it is hashed and replayed with it. */
export interface Rng {
  s: number
}

export function createRng(seed: number): Rng {
  return { s: seed >>> 0 }
}

/** Next integer in [0, max), from mulberry32. Advances rng. */
export function randInt(rng: Rng, max: number): number {
  rng.s = (rng.s + 0x6d2b79f5) >>> 0
  let t = rng.s
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) % max
}

/** Fisher-Yates shuffle, in place. */
export function shuffle<T>(rng: Rng, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randInt(rng, i + 1)
    ;[items[i], items[j]] = [items[j]!, items[i]!]
  }
  return items
}
