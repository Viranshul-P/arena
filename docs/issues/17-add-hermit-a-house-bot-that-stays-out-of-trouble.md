---
title: Add Hermit, a house bot that stays out of trouble
labels: medium, area: game
---

There are three house bots: one random, one greedy and one clever. A patient one would teach a new lesson: you can win by letting the others crash.

## What to do

1. Write `bots/hermit.js`. It stays near the centre of `nextSafe`, keeps away from other heads, and only eats when food is close.
2. Add it to `houseBots`, with one sentence about how it plays.
3. Import it in `apps/web/src/arena.ts`.
4. Add `apps/api/migrations/0002_hermit.sql` with one row for `users`, like the three in `0001_start.sql`.

## Where

- `games/snake-royale/bots/` and `src/bots.ts`
- `apps/web/src/arena.ts`
- `apps/api/migrations/`

## Done when

- [ ] Over 200 matches against Wobble, Wobble and Glutton it wins between 30% and 70%. Put the table in the pull request.
- [ ] It shows up on the landing page, in the list of opponents and on the ladder, labelled as a house bot.

## Good to know

Read `greedy.js` first. [Make your first bot](../blob/main/docs/first-bot.md) explains the ideas. Have an idea for another character? Suggest it here.
