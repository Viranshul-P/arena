---
title: Show what happened in the last round
labels: medium, area: api
---

Matches are played overnight. In the morning players want to know what happened, not only the new table.

## What to do

1. Add `GET /api/rounds/latest`: when it was, how many bots and matches, the biggest upset, and the longest match.
2. Show it on the ladder page with links to those replays.
3. An upset is a win by the bot that had the fewest points going in.

## Where

- `apps/api/src/tables.ts`
- `match_players.rivals` holds the points of the other three
- `apps/web/src/Ladder.tsx`

## Done when

- [ ] Before the first round the page says nothing about it.
- [ ] Every number comes from the database.
- [ ] Tests use `runLadder` like `apps/api/test/round.test.ts` does.
