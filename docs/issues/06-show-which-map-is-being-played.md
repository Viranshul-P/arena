---
title: Show which map is being played
labels: easy, area: web, good first issue
---

Every match picks a map, and its name is in the match state as `map`. The page does not show it, so you cannot say "my snake is bad at pillars".

## What to do

1. Show the map's name with the match on the play page and on the page of a ranked match.
2. Write names with a capital letter.

## Where

- `apps/web/src/Player.tsx`, which gets every state of the match

## Done when

- [ ] The name matches the board.
- [ ] The landing page, which uses `bare`, stays as it is.
