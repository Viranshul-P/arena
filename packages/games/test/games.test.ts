import { existsSync } from 'node:fs'
import { createRng, hashBot, playReplay, randInt, runMatch, type AnyGame, type Bot } from '@arena/engine'
import { describe, expect, test } from 'vitest'
import { games } from '../src/index.ts'

const freeze = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) Object.values(Object.freeze(value)).forEach(freeze)
  return value
}
/** The same game, but it throws if a method changes something it was given. */
function strict(game: AnyGame): AnyGame {
  return { ...game, init: (seed, setup) => freeze(game.init(seed, setup)), step: (state, actions) => freeze(game.step(state, actions)) }
}

// What every game must do, whatever its rules are. A new game gets these tests by being in the list.
describe.each(games)('$rules.id', ({ rules, houseBots }) => {
  /** Bots that never answer properly, so every move is a fallback until they are disqualified. */
  const broken = async (): Promise<Bot[]> =>
    Promise.all(Array.from({ length: rules.players }, async (_, i) => ({ name: `B${i}`, hash: await hashBot(''), act: () => ({ action: null }) })))

  test('init depends only on the seed', () => {
    const start = (seed: number) => rules.init(seed, rules.setup?.(seed))
    for (const seed of [0, 1, 2 ** 32 - 1]) expect(start(seed)).toEqual(start(seed))
    expect(new Set([1, 2, 3, 4, 5].map((seed) => JSON.stringify(start(seed)))).size).toBeGreaterThan(1)
  })

  test('broken bots are disqualified and the match ends', async () => {
    const { strikes, replay } = runMatch(strict(rules), 7, await broken())
    expect(strikes.filter((s) => s.disqualified)).toHaveLength(rules.players)
    expect(replay.result.places).toHaveLength(rules.players)
    expect(Math.min(...replay.result.places)).toBe(1)
  })

  test('matches end, never change old states, and replay exactly', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const rng = createRng(seed)
      const game = strict(rules)
      // One player gives up at a random moment. The others play the safe move.
      const quitter = randInt(rng, rules.players)
      const quits = randInt(rng, 40)
      let state = game.init(seed, game.setup?.(seed))
      const bots = Array.from({ length: rules.players }, (_, player) => ({
        name: `B${player}`,
        hash: '',
        act: () => (player === quitter && clock.turn > quits ? { error: 'gave up' } : { action: game.fallback(state, player) }),
      }))
      const clock = { turn: 0 }
      const tracked: AnyGame = {
        ...game,
        step(before, actions) {
          clock.turn++
          return (state = game.step(before, actions))
        },
      }
      const report = runMatch(tracked, seed, bots)
      expect(playReplay(game, report.replay)).toHaveLength(report.replay.actions.length + 1)
    }
  })

  test('nonsense is not a move', () => {
    const state = rules.init(1)
    for (const action of [null, undefined, '', 'constructor', -1, NaN, {}, [], true]) {
      expect(rules.validate(state, 0, action), String(action)).toBeNull()
    }
  })

  test('every house bot has a file', () => {
    expect(houseBots.length).toBeGreaterThan(0)
    for (const { id } of houseBots) {
      expect(existsSync(new URL(`../../../games/${rules.id}/bots/${id}.js`, import.meta.url)), id).toBe(true)
    }
  })
})
