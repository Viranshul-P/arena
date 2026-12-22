# Arena

Write a small bot in your browser and watch it fight. The first game is **Snake Royale**: four snakes, one board, and a floor that keeps falling away.

Practice works today. Accounts, ranked matches and leaderboards are being built next.

## Run it

You need Node 22.13 or newer and [pnpm](https://pnpm.io/installation). No accounts, no keys.

```
pnpm install
pnpm dev
```

Open http://localhost:5173.

## Useful commands

| Command | What it does |
| --- | --- |
| `pnpm match my-bot.js greedy --games 100` | Plays matches in the terminal and prints win rates |
| `pnpm check` | Types, lint and unit tests |
| `pnpm e2e` | Builds the site and plays it in Chromium, Firefox and WebKit. Run `pnpm --filter @arena/web exec playwright install` once first |

## Where things are

| Folder | What is in it |
| --- | --- |
| `games/snake-royale` | Rules, maps, renderer and house bots. Maps are drawn as text in `src/maps.ts` |
| `packages/engine` | The turn loop, seeded dice, state hashes and replays. Knows nothing about snakes |
| `packages/sandbox` | Runs bots nobody trusts inside QuickJS, with tick, memory and stack limits |
| `packages/runner` | Plays matches from the command line in worker threads |
| `apps/web` | The site |

## The one rule

The same seed, game version and bot code must give the same match on every machine. So game code uses whole numbers and `randInt()`, never `Math.random` or `Date`. Lint and the state hash both check this.

## Licence

MIT
