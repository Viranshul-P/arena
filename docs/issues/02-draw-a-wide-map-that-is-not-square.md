---
title: Draw a wide map that is not square
labels: easy, area: game, good first issue
---

All maps are 17 by 17. The rules and the renderer accept any rectangle, but nobody has drawn one yet.

## What to do

1. Add a map called `canal`, 21 tiles wide and 13 high, with a few walls that split it into lanes.
2. Raise `version` in `rules.ts` (for example 1.0.0 to 1.1.0), because old replays play differently with a new map in the list. Then run `pnpm vitest run packages/runner -u`, which updates one hash in `packages/runner/test/match.test.ts`. If another map was merged first, just raise the number again.

## Where

- `games/snake-royale/src/maps.ts`

## Done when

- [ ] `pnpm test` passes.
- [ ] The board, the name labels and the falling floor look right on a desktop and on a 360 pixel wide screen.
- [ ] The pull request has a screenshot of both.

## Good to know

The board is always drawn in a square canvas, so a wide map leaves empty space above and below. That is fine.
