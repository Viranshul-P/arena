---
title: Test the rules with random moves
labels: easy, area: game, good first issue
---

The tests play whole matches, but always with the safe fallback move. Random moves reach stranger boards: pile-ups, three snakes on one tile, deaths on falling floor.

## What to do

1. Play 200 matches with random valid moves, using a seeded `createRng` so a failure can be repeated.
2. After every turn check that: living snakes have a head on the board, no two pieces of food share a tile, no food lies on a wall, and `length` equals the body's length.

## Where

- `games/snake-royale/test/rules.test.ts`

## Done when

- [ ] The test takes less than 5 seconds.
- [ ] When it fails, the message names the seed and the turn.

## Good to know

If you find a real bug, do not hide it. Post the seed here.
