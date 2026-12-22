---
title: Remember the opponents you picked
labels: easy, area: web, good first issue
---

The play page keeps your code when you reload, but it forgets your three opponents and starts with the default ones again.

## What to do

1. Save the opponents when they change, and use them when the page opens.
2. A link such as `/play?vs=flood` still wins over what was saved.
3. Ignore saved names that are not house bots any more.

## Where

- `firstRivals` and `setRivals` in `apps/web/src/Play.tsx`
- `read` and `write` in `apps/web/src/storage.ts`

## Done when

- [ ] A test in `apps/web/e2e/arena.spec.ts` picks an opponent, reloads, and still sees it.
