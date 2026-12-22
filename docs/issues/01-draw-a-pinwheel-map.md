---
title: Draw a pinwheel map
labels: easy, area: game, good first issue
---

There are three maps: field, pillars and crossing. More maps make matches less predictable, and a map is only a picture made of text.

## What to do

1. Add a map called `pinwheel` to `drawings`: four short wall arms that turn around an open centre.
2. Use four heads (`^ v < >`), each with two floor tiles behind it.
3. Raise `version` in `rules.ts` (for example 1.0.0 to 1.1.0), because old replays play differently with a new map in the list. Then run `pnpm vitest run packages/runner -u`, which updates one hash in `packages/runner/test/match.test.ts`. If another map was merged first, just raise the number again.

## Where

- `games/snake-royale/src/maps.ts`

## Done when

- [ ] `pnpm test` passes. It checks that nobody starts on a wall or on another snake.
- [ ] Turning the map by 90 degrees gives the same map, so no seat has an advantage.
- [ ] The pull request has a screenshot of a match on it.

## Good to know

To see your map, run matches on the play page until it comes up, or remove the other maps for a moment.
