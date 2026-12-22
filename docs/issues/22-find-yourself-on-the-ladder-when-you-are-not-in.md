---
title: Find yourself on the ladder when you are not in the top 100
labels: medium, area: api
---

`GET /api/leaderboard` returns the first 100. A player on rank 240 opens the ladder and is simply not there.

## What to do

1. When a signed-in player is outside the top 100, also return the five rows above and below them.
2. Show them under the table, with a gap that makes the jump clear.

## Where

- `apps/api/src/tables.ts`
- `apps/api/src/types.ts`
- `apps/web/src/Ladder.tsx`

## Done when

- [ ] Tests in `apps/api/test` cover a player inside the top 100, outside it, last on the ladder, and signed out.
- [ ] Ranks are right when points are equal.
- [ ] The query uses an index and never reads the whole table twice.

## Good to know

The answer is cached for everyone (`Cache-Control: public`). Do not put one player's rows into it. Use a second address.
