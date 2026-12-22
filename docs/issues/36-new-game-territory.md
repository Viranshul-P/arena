---
title: New game: Territory
labels: hard, area: game
---

Walk out, draw a line, come home, and everything inside is yours. Get cut off and you lose the trail. Easy to understand and tense to watch.

## What to do

1. Post the rules here first: how land is claimed, what happens when lines cross, when a match ends, and what a bot can see.
2. Build it as `games/territory` by following [the new game guide](../blob/main/docs/new-game.md): rules, tests, a renderer, and three house bots.

## Where

- New folder `games/territory`
- `packages/games/src/index.ts`

## Done when

- [ ] It passes the shared tests, and has its own tests for claiming land, also when two players close a loop on the same turn.
- [ ] Bots get the board in a form that a beginner can use in ten lines.
- [ ] `pnpm match --game territory` works, and a match takes less than a second in the terminal.

## Good to know

What a bot sees is sent as JSON every turn. For a big board, send rows as strings instead of one object per tile.

**This one needs a plan.** Comment `/take`, post how you want to build it, and wait for an OK before you write much code.
