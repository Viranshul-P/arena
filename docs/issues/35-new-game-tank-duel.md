---
title: New game: Tank Duel
labels: hard, area: game
---

Two tanks, one maze, shells that bounce. The first game with aiming, for people who like geometry.

## What to do

1. Post the rules here first: board, moves, how shells travel and bounce, how a match ends, and what a bot can see. Keep it to one page.
2. Build it as `games/tank-duel` by following [the new game guide](../blob/main/docs/new-game.md): rules, tests, a renderer, and three house bots from silly to strong.

## Where

- New folder `games/tank-duel`
- `packages/games/src/index.ts`

## Done when

- [ ] It passes the shared tests, and has its own tests for every rule.
- [ ] Only whole numbers. Move on a grid, or use fixed steps.
- [ ] Two equal bots each win between 45% and 55% over 1000 matches, so no side has an advantage.
- [ ] `pnpm match --game tank-duel` works.

## Good to know

Two pull requests are easier to review: the rules first, then the renderer.

**This one needs a plan.** Comment `/take`, post how you want to build it, and wait for an OK before you write much code.
