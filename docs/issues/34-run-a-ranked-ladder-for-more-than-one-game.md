---
title: Run a ranked ladder for more than one game
labels: hard, area: api
---

The tables already have a `game` column, but the code always writes `snake-royale`. A second game needs its own season, table and nightly round.

## What to do

1. Replace the constant `GAME` with a value that comes from the request and is checked against the list of games.
2. Rounds need to know their game, and one game's unfinished round must not block another's.
3. Decide whether five submissions a day is per game.

## Where

- `GAME` in `apps/api/src/env.ts` and everywhere it is used
- `apps/api/src/ladder.ts`
- `packages/runner/src/ladder.ts`
- A new migration in `apps/api/migrations`

## Done when

- [ ] Tests play a round of two games in one database, and the ratings do not mix.
- [ ] Existing data moves over without loss.
- [ ] Running any round twice still changes nothing.

## Good to know

[Low Bid](../blob/main/docs/new-game.md) makes a good second game for the tests.

**This one needs a plan.** Comment `/take`, post how you want to build it, and wait for an OK before you write much code.
