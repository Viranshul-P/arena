---
title: Tell players why their ranked bot got a strike
labels: medium, area: runner
---

In practice you see every strike. In ranked matches they are thrown away, so a bot that crashes at night just loses and its owner never learns why.

## What to do

1. Keep the reasons and turns of strikes through play, upload and database.
2. Show them on the profile **only to the owner**.
3. Never keep `console.log` output.

## Where

- `playLadder` and `settle` in `packages/runner/src/ladder.ts`. A comment there explains why strikes are dropped today
- A new migration in `apps/api/migrations`
- `apps/api/src/ladder.ts` and `apps/api/src/tables.ts`
- `apps/web/src/Profile.tsx`

## Done when

- [ ] A test proves that other players and signed-out visitors cannot get the reasons.
- [ ] Reasons are cut to a fixed length and shown as plain text, because a bot can put anything into its error.
- [ ] Running a round twice still changes nothing.

## Good to know

The profile address is public. Put this behind its own address that needs a sign-in.
