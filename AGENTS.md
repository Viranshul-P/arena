# The code on one page

For people and for AI coding tools. Read this before you change anything.

## How a match works

```
bot code ──> sandbox (QuickJS, one per bot) ──> engine (asks each bot, applies the rules) ──> replay
```

1. `apps/web` or `packages/runner` starts a worker and sends it a seed and four bots.
2. `packages/sandbox` starts one QuickJS per bot and gives it ticks, memory and stack limits.
3. `packages/engine` loops: `observe` for each player, `act()` in the sandbox, `validate`, then `step`.
4. The result is a replay: seed, the game's `setup` value (Snake Royale keeps the map name there), moves and a hash per turn. Anyone can run it again and must get the same hashes.

A ranked round is `plan`, `play`, `upload` in `packages/runner/src/ladder.ts`. `apps/api` stores the outcome and never runs a bot.

## Where things are

| Folder | What is in it |
| --- | --- |
| `games/<id>` | One game: rules, maps, renderer and house bots |
| `packages/games` | The list of games, and the tests all of them must pass |
| `packages/engine` | The turn loop, seeded dice, hashes and replays. Knows no game |
| `packages/sandbox` | Runs code nobody trusts |
| `packages/rating` | Points, and who plays whom |
| `packages/runner` | Command line matches and ranked rounds |
| `apps/web` | The site: React, no router library, one stylesheet |
| `apps/api` | One Cloudflare Worker: Hono, D1 (SQLite) and R2 (files) |

## Rules

1. **Same seed, same match, everywhere.** Game and engine code uses whole numbers and `randInt()`. Never `Math.random`, `Date`, or a float in the state.
2. **`step` never changes the state it was given.** It returns a new one.
3. **Old replays must keep playing.** To add a map, draw a new one and record its checksum in `games/snake-royale/test/replays.test.ts`; the test tells you the line. Do not bump `version`. Never change or remove a map that is there. Changing a *rule* does stop old replays: bump `version` in the game's rules and say so in the pull request. The test that plays the kept replay will fail then, on purpose.
4. **Never run a bot outside QuickJS**, and never give a bot a new function from outside.
5. **Treat replays, challenge links and request bodies as hostile.** Check them, limit their size, and test the refusal.
6. **Never show invented players, ranks or numbers.** Sample data says "sample data".
7. **Free forever.** No paid service, and no feature that only works with an account somewhere. The Worker has 10 ms of CPU, so heavy work belongs in the browser or the runner.
8. **No new dependency** unless the issue says so.
9. **A migration that is on `main` is never edited.** Add `apps/api/migrations/0002_....sql`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Site on :5173 and API on :8787 |
| `pnpm check` | Types, lint and unit tests. Must pass before you open a pull request |
| `pnpm e2e` | Plays the built site in real browsers |
| `pnpm match my-bots/snake.js flood --games 100` | Win rates in the terminal |
| `pnpm ladder` | One ranked round on the local database |

## Style

- Small, plain functions. Copy the style of the file you are in.
- Comments say *why*, never *what*.
- On the site: colours come from the variables at the top of `styles.css`, buttons use the `tile` class, everything works with a keyboard and on a screen 360 pixels wide.
