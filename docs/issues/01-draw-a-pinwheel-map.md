---
title: Draw a pinwheel map
labels: Easy, area: game, good first issue
---

There are three maps: field, pillars and crossing. More maps make matches less predictable, and a map is only a picture made of text.

## What to do

1. Add a map called `pinwheel` to `drawings`: four short wall arms that turn around an open centre.
2. Use four heads (`^ v < >`), each with two floor tiles behind it.
3. Do not change `version` in `rules.ts`. Run `pnpm test`: it fails once and prints one line for your new map. Add that line to `recorded` in `games/snake-royale/test/replays.test.ts`.

## Where

- `games/snake-royale/src/maps.ts`
- `games/snake-royale/test/replays.test.ts` (one line)

## Done when

- [ ] `pnpm test` passes. It checks that nobody starts on a wall or on another snake.
- [ ] Turning the map by 90 degrees gives the same map, so no seat has an advantage.
- [ ] The pull request has a screenshot of a match on it.

## Good to know

To see your map, run matches on the play page until it comes up, or remove the other maps for a moment.
