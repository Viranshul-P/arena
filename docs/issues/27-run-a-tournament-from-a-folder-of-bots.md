---
title: Run a tournament from a folder of bots
labels: medium, area: runner
---

A college club wants an offline event: everyone hands in a file, and one laptop finds the winner. No accounts, no internet.

## What to do

1. Add `pnpm tournament bots/ --rounds 20`. It loads every `.js` file, plays rounds, and prints a table.
2. Reuse `planRound` and `rateRound`, so the points mean the same as on the site.
3. Write the replays to a folder with `--save`.

## Where

- New file `packages/runner/src/tournament.ts`
- `packages/rating/src/index.ts`
- `playLadder` in `packages/runner/src/ladder.ts` shows how to use every core

## Done when

- [ ] The same folder and seed give the same table twice.
- [ ] Fewer than four files are filled up with house bots.
- [ ] A bot that breaks a match does not stop the tournament, and the table says so.
- [ ] `docs/` has a short page about running an event.
