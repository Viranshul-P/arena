# Arena

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)

**Write a small bot in your browser and watch it fight.** The first game is Snake Royale: four snakes, one board, and a floor that keeps falling away.

![Four snakes fighting on a shrinking board](docs/images/match.gif)

- **Start in seconds.** Practise without an account. The first bot already works, and you make it smarter one line at a time.
- **Climb a ladder.** Submit your snake and it plays ranked matches overnight. Challenge a friend with a link, or start a league for your class.
- **Fair by design.** The same seed gives the same match on every machine, so anyone can check any replay.
- **Free.** Open source, and built to run on free hosting only.

⭐ **Like the idea? [Star the repository](https://github.com/Viranshul-P/arena).** It helps other players and contributors find it.

Arena is not hosted yet, but all of it runs on your computer.

| Write | Climb |
| --- | --- |
| ![The editor next to a running match](docs/images/play.png) | ![The ladder, showing sample data from the local setup](docs/images/ladder.png) |

New here? [Make your first bot](docs/first-bot.md). It takes about 20 minutes and gets you from 1 win in 4 to 3 in 4.

## Run it

You need Node 22.13 or newer and [pnpm](https://pnpm.io/installation). No accounts, no keys.

```
git clone https://github.com/Viranshul-P/arena
cd arena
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
| `pnpm match my-bots/snake.js greedy --games 100` | Plays matches in the terminal and prints win rates |
| `pnpm tournament bots/ --rounds 20` | Plays every `.js` file in a folder as an offline event and prints a table |
| `pnpm ladder` | Plays a ranked round on your computer and updates the local ladder |
| `pnpm check` | Types, lint and unit tests |
| `pnpm e2e` | Builds the site and plays it in Chromium, Firefox and WebKit. Run `pnpm --filter @arena/web exec playwright install` once first |

## Where things are

| Folder | What is in it |
| --- | --- |
| `games/snake-royale` | Rules, maps, renderer and house bots. Maps are drawn as text in `src/maps.ts` |
| `games/territory` | Rules, renderer and house bots. Only playable in the terminal for now |
| `packages/games` | The list of games, and the tests every game must pass |
| `packages/engine` | The turn loop, seeded dice, state hashes and replays. Knows nothing about snakes |
| `packages/sandbox` | Runs bots nobody trusts inside QuickJS, with tick, memory and stack limits |
| `packages/rating` | Points, and who plays whom in a ranked round |
| `packages/runner` | Plays matches and ranked rounds in worker threads |
| `apps/web` | The site |
| `apps/api` | Sign-in, submissions, leagues, tables and the ladder. One Cloudflare Worker |

[docs/hosting.md](docs/hosting.md) covers the free hosting limits and how the ranked ladder runs. Running an offline event with a folder of bot files? See [docs/tournament.md](docs/tournament.md).

## The one rule

The same seed, game version and bot code must give the same match on every machine. So game code uses whole numbers and `randInt()`, never `Math.random` or `Date`. Lint and the state hash both check this.

Bots are code from strangers. They run inside [QuickJS](https://bellard.org/quickjs/), compiled to WebAssembly, with limits on work, memory and stack, and without network or files. See [SECURITY.md](SECURITY.md).

## Help build it

You do not need to be an expert. There are issues for drawing maps, writing bots, web pages, databases and sandboxes, each with the files to change and how to know you are done.

1. Read [CONTRIBUTING.md](CONTRIBUTING.md).
2. See every task in [Start here](../../issues/41), or pick a [good first issue](../../issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22+no%3Aassignee) and comment `/take`.

**Taking part in Social Winter of Code?** This project is part of SWOC Season 7. Tasks with the [`SWoC27` label](https://github.com/Viranshul-P/arena/issues?q=is%3Aissue+is%3Aopen+label%3ASWoC27+no%3Aassignee) are ready to take. The coding period has started, so good pull requests are merged as soon as they are ready.

[AGENTS.md](AGENTS.md) shows the code on one page. [Add a new game](docs/new-game.md) builds a complete tiny game step by step.

Still to come, all open for contributors: Python bots, Tank Duel, Territory, college leagues, spotting copied bots and teaming, and video export.

## Licence

[MIT](LICENSE)
