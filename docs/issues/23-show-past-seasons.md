---
title: Show past seasons
labels: medium, area: api
---

A season lasts six weeks. When a new one starts, the old table disappears from the site, although all its data is still in the database.

## What to do

1. Accept `?season=2` on `/api/leaderboard`. A season that does not exist is a 404.
2. Add a list of seasons to the ladder page.
3. Hide climbers on old seasons.

## Where

- `apps/api/src/tables.ts`
- `apps/web/src/Ladder.tsx`

## Done when

- [ ] Tests cover the current season, an old one, a missing one and nonsense such as `?season=abc`.
- [ ] The address in the browser changes, so an old season can be shared.

## Good to know

`apps/api/test/round.test.ts` already starts a second season. Copy how it does that.
