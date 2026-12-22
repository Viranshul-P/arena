# Arena

Write a small bot in your browser and watch it fight. The first game is **Snake Royale**: four snakes, one board, and a floor that keeps falling away.

Practise without an account. When your snake is ready, sign in and submit it: it plays ranked matches overnight and climbs a ladder. Nothing is hosted yet, but all of it runs on your computer.

## Run it

You need Node 22.13 or newer and [pnpm](https://pnpm.io/installation). No accounts, no keys.

```
pnpm install
pnpm dev
```

Open http://localhost:5173. Sign in there with any name: that shortcut only exists on your own computer.

To see a full ladder, run this in a second terminal:

```
pnpm ladder
```

It adds eight bots marked "sample data", plays a ranked round and prints the table. Run it again and nothing changes, because a round only counts once. `pnpm ladder --round anything-new` plays another. Your local database is in `apps/api/.wrangler`; delete that folder to start over.

## Useful commands

| Command | What it does |
| --- | --- |
| `pnpm match my-bot.js greedy --games 100` | Plays matches in the terminal and prints win rates |
| `pnpm ladder` | Plays a ranked round on your computer and updates the local ladder |
| `pnpm check` | Types, lint and unit tests |
| `pnpm e2e` | Builds the site and plays it in Chromium, Firefox and WebKit. Run `pnpm --filter @arena/web exec playwright install` once first |

## Where things are

| Folder | What is in it |
| --- | --- |
| `games/snake-royale` | Rules, maps, renderer and house bots. Maps are drawn as text in `src/maps.ts` |
| `packages/engine` | The turn loop, seeded dice, state hashes and replays. Knows nothing about snakes |
| `packages/sandbox` | Runs bots nobody trusts inside QuickJS, with tick, memory and stack limits |
| `packages/rating` | Points, and who plays whom in a ranked round |
| `packages/runner` | Plays matches and ranked rounds in worker threads |
| `apps/web` | The site |
| `apps/api` | Sign-in, submissions, leagues, tables and the ladder. One Cloudflare Worker |

[docs/hosting.md](docs/hosting.md) covers the free hosting limits and how the ranked ladder runs.

## The one rule

The same seed, game version and bot code must give the same match on every machine. So game code uses whole numbers and `randInt()`, never `Math.random` or `Date`. Lint and the state hash both check this.

## Licence

MIT
