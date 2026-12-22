---
title: Show knockouts on the scoreboard
labels: easy, area: web, good first issue
---

The game counts how many rivals each snake knocked out (`kills` on every snake), but nobody ever sees it.

## What to do

1. Show the number next to a snake's length once it is above 0, for example `length 9, 2 knockouts`.
2. Write `1 knockout` for one.

## Where

- The `snakes` list in `apps/web/src/Player.tsx`

## Done when

- [ ] The number goes up at the right turn, and down again when you drag the slider back.
- [ ] Nothing wraps or is cut off on a 360 pixel wide screen.
