---
title: Draw a wide map that is not square
labels: Easy, area: game, good first issue
---

All maps are 17 by 17. The rules and the renderer accept any rectangle, but nobody has drawn one yet.

## What to do

1. Add a map called `canal`, 21 tiles wide and 13 high, with a few walls that split it into lanes.
2. Do not change `version` in `rules.ts`. Run `pnpm test`: it fails once and prints one line for your new map. Add that line to `recorded` in `games/snake-royale/test/replays.test.ts`.

## Where

- `games/snake-royale/src/maps.ts`
- `games/snake-royale/test/replays.test.ts` (one line)

## Done when

- [ ] `pnpm test` passes.
- [ ] The board, the name labels and the falling floor look right on a desktop and on a 360 pixel wide screen.
- [ ] The pull request has a screenshot of both.

## Good to know

The board is always drawn in a square canvas, so a wide map leaves empty space above and below. That is fine.
