import { readFileSync } from 'node:fs'
import { hashState, parseReplay, playReplay, runMatch, type Replay } from '@arena/engine'
import { afterEach, expect, test } from 'vitest'
import { FIRST_MAPS, maps, parseMap, snakeRoyale as game, type Direction } from '../src/index.ts'

/**
 * Every map in the game, with a checksum of its walls and starts.
 * Add a line for a new map. Never change or delete a line: replays were played on that map.
 */
const recorded: Record<string, string> = {
  field: '1f1ccb24dc839e3d',
  pillars: 'eecb1e59097e15fb',
  crossing: '52d5174e2460cd32',
}

test('no existing map was changed or removed', () => {
  for (const [name, checksum] of Object.entries(recorded)) {
    const map = maps.find((m) => m.name === name)
    const help = `The map "${name}" was changed or removed, so replays played on it would stop working. Put it back as it was, and add your drawing as a new map with a new name.`
    expect(map && hashState(map), help).toBe(checksum)
  }
})

test('every map is recorded', () => {
  for (const map of maps) {
    const help = `New map! One more step: add this line to "recorded" in games/snake-royale/test/replays.test.ts\n  ${map.name}: '${hashState(map)}',`
    expect(recorded[map.name], help).toBeDefined()
  }
})

// Saved by `pnpm match starter random greedy flood --seed 1 --save ...` before replays named their map.
const text = readFileSync(new URL('./replays/1.0.0.json', import.meta.url), 'utf8')
const old = () => parseReplay(text, game) as Replay<Direction>

const shipped = [...maps]
afterEach(() => void maps.splice(0, maps.length, ...shipped))
/** At both ends, so that no position in the list stays what it was. */
function addMaps() {
  const drawing = '..>...v..\n.........\n....#....\n.........\n..^...<..\n.........\n.........'
  maps.unshift(parseMap('added-first', drawing))
  maps.push(parseMap('added-last', drawing))
}

test('a 1.0.0 replay still plays after maps were added', () => {
  addMaps()
  const states = playReplay(game, old())
  expect(states).toHaveLength(old().actions.length + 1)
  expect(states[0]!.map).toBe('pillars')
  expect(hashState(states.at(-1))).toBe('ef9ff8575c23084c')
})

test('a seed without a named map picks what 1.0.0 picked', () => {
  addMaps()
  expect(Array.from({ length: 12 }, (_, seed) => game.init(seed).map)).toEqual(
    ['crossing', 'pillars', 'crossing', 'pillars', 'crossing', 'field', 'field', 'pillars', 'field', 'pillars', 'crossing', 'crossing'],
  )
  expect(FIRST_MAPS).toEqual(['field', 'pillars', 'crossing'])
})

test('a new replay names its map and survives further maps', () => {
  addMaps()
  const bots = Array.from({ length: game.players }, (_, i) => ({ name: `B${i}`, hash: '', act: () => ({ action: 'up' }) }))
  const seed = Array.from({ length: 100 }, (_, i) => i).find((i) => game.setup!(i) === 'added-last')!
  const { replay } = runMatch(game, seed, bots)
  expect(replay.setup).toBe('added-last')
  maps.push(parseMap('later', '>v\n^<'))
  expect(playReplay(game, replay)[0]!.map).toBe('added-last')
  expect(() => playReplay(game, { ...replay, setup: 'added-first' + 'x' })).toThrow(/does not have/)
  expect(() => playReplay(game, { ...replay, setup: 'field' })).toThrow(/turn 0/)
  expect(() => playReplay(game, { ...replay, setup: undefined })).toThrow(/turn 0/)
})

test('edited replays are still refused', () => {
  const replay = old()
  expect(() => playReplay(game, { ...replay, setup: 'field' })).toThrow(/turn 0/)
  expect(() => playReplay(game, { ...replay, seed: 2 })).toThrow(/turn 0/)
  expect(() => playReplay(game, { ...replay, result: { places: [1, 2, 3, 4] } })).toThrow(/result/)
  expect(() => playReplay(game, { ...replay, actions: replay.actions.with(3, ['up', 'up', 'up', 'up']) })).toThrow(/turn 4/)
  for (const setup of ['', 'nowhere', '__proto__', 'constructor']) {
    expect(() => playReplay(game, { ...replay, setup }), setup).toThrow(/map that Arena does not have/)
  }
})
