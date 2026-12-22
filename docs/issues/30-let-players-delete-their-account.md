---
title: Let players delete their account
labels: medium, area: api
---

People must be able to leave and take their data with them. Today there is no way to do that.

## What to do

1. Add a delete button on your own profile. It asks you to type your name first.
2. Remove the sign-in, all code files, league places and the GitHub id.
3. Keep past matches working for the other players by showing the name as "Deleted player".
4. Talk through leagues they own and an open round here first.

## Where

- `apps/api/src/players.ts` and `auth.ts`
- `apps/api/src/tables.ts`
- `apps/web/src/Profile.tsx`

## Done when

- [ ] Tests show that the code is gone from storage, the old session stops working, and signing in again makes a fresh account.
- [ ] A round that was already open still finishes.

## Good to know

Replay files also contain the bot's name. Say in your plan what should happen to them.
