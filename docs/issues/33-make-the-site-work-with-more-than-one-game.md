---
title: Make the site work with more than one game
labels: hard, area: web
---

The engine, sandbox and terminal can run any game. The site only knows Snake Royale. Tank Duel and Territory need this before anyone can play them in the browser.

## What to do

1. Decide what a game has to give the site: renderer, starter bot, editor types, a sentence for each event, the scoreboard line.
2. Write that down as a type, move Snake Royale behind it, and let the address choose the game.
3. Keep Snake Royale's pages and shared links working.

## Where

- `apps/web/src/arena.ts`, `Player.tsx`, `Play.tsx`, `Editor.tsx`, `Replay.tsx` and `rankCard.ts`
- `packages/games/src/index.ts`

## Done when

- [ ] Low Bid from [the new game guide](../blob/main/docs/new-game.md) can be played on the site by adding only its own folder and one entry. Try it, but do not commit it.
- [ ] A game's code is only downloaded when it is played.
- [ ] No visible change for Snake Royale, and all e2e tests pass.

## Good to know

This is best done as several pull requests. Put the list in your plan.

**This one needs a plan.** Comment `/take`, post how you want to build it, and wait for an OK before you write much code.
