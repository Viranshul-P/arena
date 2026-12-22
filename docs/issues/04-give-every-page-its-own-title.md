---
title: Give every page its own title
labels: easy, area: web, good first issue
---

Every page is called "Arena: write a snake, watch it fight". With five tabs open, or in the browser history, you cannot tell them apart.

## What to do

1. Set `document.title` for each page, such as `Ladder - Arena`.
2. For a profile use the player's name, and for a league its name, once they have loaded.

## Where

- `page()` in `apps/web/src/main.tsx`
- `apps/web/src/Profile.tsx` and `Ladder.tsx` for the names

## Done when

- [ ] Every page in the menu, a profile, a league and the "Nothing here" page have different titles.
- [ ] A test in `apps/web/e2e/arena.spec.ts` checks two of them.
