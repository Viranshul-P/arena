---
title: Let the owner rename, tidy up or close a league
labels: medium, area: api
---

Whoever starts a league cannot fix a typo in its name, remove someone, or close it. The owner can even leave, and the league stays behind with nobody in charge.

## What to do

1. The owner can rename the league, remove a member, and delete it after a confirmation.
2. Decide with a maintainer here what happens when the owner leaves.

## Where

- The league routes in `apps/api/src/players.ts`
- `LeaguePage` in `apps/web/src/Ladder.tsx`

## Done when

- [ ] Tests prove that a member who is not the owner, and someone signed out, get refused for every one of these.
- [ ] Deleting removes the members and the league together, or neither.

## Good to know

Use `DB.batch` for the delete. It is one transaction.
