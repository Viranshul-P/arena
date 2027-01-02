# Add a new game

A game is one folder with a few pure functions. The sandbox, replays, seeds, time limits and command line already work for any game. The site and the ranked ladder still only know Snake Royale, so a new game first becomes playable in the terminal. See [what is not ready](#what-is-not-ready-yet).

Open an issue before you start, and agree on the rules there. A good game has short turns, few rules, and is fun to *watch*.

This guide builds **Low Bid**, a complete tiny game: each turn everyone bids 1 to 9 for a prize, and the lowest bid that nobody else made wins it.

## 1. Make the folder

`games/low-bid/package.json`:

```json
{
  "name": "@arena/low-bid",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": "./src/index.ts",
  "dependencies": { "@arena/engine": "workspace:*" }
}
```

## 2. Write the rules

`games/low-bid/src/index.ts`:

```ts
import { createRng, randInt, type Game, type Rng } from '@arena/engine'

const GOAL = 10
const MAX_TURNS = 40

interface State {
  turn: number
  rng: Rng
  prize: number
  scores: number[]
  /** Disqualified players. */
  out: boolean[]
  lastBids: (number | null)[]
}
interface Observation {
  turn: number
  you: number
  prize: number
  scores: number[]
  lastBids: (number | null)[]
}

export const lowBid: Game<State, number, Observation> = {
  id: 'low-bid',
  version: '1.0.0',
  players: 4,

  init(seed) {
    const rng = createRng(seed)
    return { turn: 0, rng, prize: 1 + randInt(rng, 3), scores: [0, 0, 0, 0], out: [false, false, false, false], lastBids: [] }
  },

  observe({ turn, prize, scores, out, lastBids }, you) {
    return out[you] ? null : { turn, you, prize, scores, lastBids }
  },

  validate(_state, _player, action) {
    return Number.isInteger(action) && (action as number) >= 1 && (action as number) <= 9 ? (action as number) : null
  },

  fallback: () => 9,

  step(state, bids) {
    const rng = { ...state.rng }
    const alone = bids.filter((bid) => bid !== null && bids.indexOf(bid) === bids.lastIndexOf(bid)) as number[]
    const winner = alone.length > 0 ? bids.indexOf(Math.min(...alone)) : -1
    return {
      turn: state.turn + 1,
      rng,
      prize: 1 + randInt(rng, 3),
      scores: state.scores.map((score, player) => (player === winner ? score + state.prize : score)),
      out: state.out.map((out, player) => out || bids[player] === null),
      lastBids: bids,
    }
  },

  result({ turn, scores, out }) {
    const playing = out.filter((o) => !o).length
    if (playing > 1 && turn < MAX_TURNS && Math.max(...scores) < GOAL) return null
    const score = (player: number) => (out[player] ? -1 : scores[player]!)
    return { places: scores.map((_, me) => 1 + scores.filter((_, other) => score(other) > score(me)).length) }
  },
}

export const houseBots = [
  { id: 'random', name: 'Dice', about: 'Bids any number.' },
  { id: 'two', name: 'Two', about: 'Always bids 2.' },
] as const
```

What each function must do is written next to it in `packages/engine/src/game.ts`. The rules that trip people up:

- **Only whole numbers in the state.** A float can differ between machines. The hash throws if it finds one.
- **Keep the dice in the state**, and copy them in `step` before you roll: `const rng = { ...state.rng }`.
- **`step` returns a new state.** Arrays from the old one may be reused, but never changed.
- **A `null` move from a player who is still in means disqualified.** Put that player out.
- **Everyone moves at the same time.** For a game with turns, ignore the moves of players who are not up.
- **Every match must end.** Set a turn limit.
- **A list that will grow, such as maps, needs `setup`.** A replay keeps only the seed, so a longer list would give an old seed something else. Return the choice from `setup(seed)`: the replay records it and hands it back to `init`, where you refuse values you do not know. Snake Royale does this for its maps.

## 3. Add house bots

At least one, because they fill empty seats. They are plain scripts, like a player's bot.

`games/low-bid/bots/random.js`:

```js
function act() {
  return 1 + Math.floor(Math.random() * 9)
}
```

`games/low-bid/bots/two.js`:

```js
function act() {
  return 2
}
```

## 4. Put it in the list

In `packages/games/package.json`, add `"@arena/low-bid": "workspace:*"` to the dependencies. Then in `packages/games/src/index.ts`:

```ts
import { houseBots as lowBidBots, lowBid } from '@arena/low-bid'

export const games: readonly GameEntry[] = [
  { rules: snakeRoyale, houseBots },
  { rules: lowBid, houseBots: lowBidBots },
]
```

## 5. Run it

```
pnpm install
pnpm test
pnpm match --game low-bid random two --games 100
```

`packages/games/test/games.test.ts` now also tests your game: same seed, same start; old states never change; broken bots are put out; every match ends and replays exactly. Write your own tests for the rules themselves, like `games/snake-royale/test/rules.test.ts` does.

## 6. Draw it

Write `drawMatch(ctx, states, position, options)` in `src/renderer.ts`, like Snake Royale does. `position` 12.5 means halfway through turn 13. Draw only from the arguments and remember nothing between calls. That is what makes the replay slider work backwards.

Tell players apart by more than colour.

## What is not ready yet

These places still only know Snake Royale. Each has an issue, so check there first:

- `apps/web`: the play page, the replay viewer and the editor's types.
- `apps/api`: the tables have a `game` column, but the code always uses `GAME` from `src/env.ts`.
- `packages/runner/src/ladder.ts`: ranked rounds.
