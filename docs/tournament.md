# Run an offline tournament

A college club can hand in bot files and let one laptop find the winner. The tournament needs **no accounts and no internet**: every bot still runs inside the same QuickJS sandbox as on the website, with the same limits.

## 1. Collect the bots

Put every entrant's `.js` file in one folder, for example `bots/`.

- The file name is the bot's name in the table (`flood.js` becomes **flood**).
- Only `.js` files are read; other files and subfolders are ignored.
- File names are sorted before the rounds are planned, so the folder's operating-system order cannot change the result. Keep the same file names between runs.

## 2. Run it

From the repository root:

```
pnpm tournament bots/ --rounds 20
```

The command loads every `.js` file, plays the rounds and prints a table with rank, played matches, wins, points and broken matches.

| Flag | Default | What it does |
| --- | --- | --- |
| `<folder>` | required | The folder that contains the `.js` files |
| `--rounds <n>` | `20` | How many rounds to play |
| `--seed <text>` | `1` | Any text. The same folder and seed always give the same table |
| `--save <dir>` | off | Write every finished replay into this folder |
| `--help` | — | Print the usage text |

A quicker run for testing the setup is `pnpm tournament bots/ --rounds 2`.

## How the scoring works

Each round is scheduled and rated with the same [`planRound` and `rateRound`](../packages/rating/src/index.ts) functions the website ladder uses, and the worker pool follows [`playLadder`](../packages/runner/src/ladder.ts). Ratings carry from one round to the next, so `--rounds 20` plays twenty rated rounds. `points` is the same `mu - 3 sigma` number shown on the site.

The round seed is derived from the `--seed` value, the round number and the sorted file names. That is why **the same folder and seed give the same table twice**, on any machine.

## Fewer than four bots

Snake Royale has four seats. When the folder contains fewer than four `.js` files, the empty seats are filled with the built-in house bots (Wobble, Glutton, Surveyor, Hermit), exactly like `pnpm match`. House-bot rows are marked `yes` in the `house` column; they are fillers, not entrants.

## When a bot breaks

A bot that loops, runs out of memory or otherwise breaks a match does **not** stop the tournament:

- The void match is charged to that bot and counted in its `broken` column. Breaking a match is treated as losing it, the same rule the ladder uses, so stalling cannot help.
- The rest of the match and every later match keep running, and the reason is printed under the table.
- If a whole worker fails and the sandbox cannot name the seat, that match is skipped and listed in the notes instead of being rated.

## Save the replays

Add `--save` to keep every finished match:

```
pnpm tournament bots/ --rounds 20 --save replays/
```

Replays are named `round-01-match-001.json` and so on. They are ordinary Arena replays: open the [Replays page](http://localhost:5173/replay) (`pnpm dev`) and drop a file in to watch that match again, or keep the folder as the event record.

## Event-day checklist

1. Install once with `pnpm install` and run `pnpm check` on the laptop before the event.
2. Collect every file in one folder and print a quick `--rounds 2` table to confirm all files load.
3. Decide on the seed beforehand and write it down; use `--save` if anyone may want to rewatch a match.
4. Run the full `--rounds 20` once, and run it again with the same seed if the result needs checking — the table will be identical.
