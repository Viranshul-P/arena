---
title: Show whether this code is already on the ladder
labels: easy, area: web, good first issue
---

After you submit, you go on editing. Soon you no longer know whether the code in front of you is the one that plays ranked matches.

## What to do

1. Compare the hash of the code with `me.current`, which the server already sends.
2. Show a short line near **Submit to ladder**: "This version is on the ladder" or "Changed since you submitted".
3. Show nothing to people who are not signed in or have never submitted.

## Where

- `apps/web/src/Play.tsx`
- `hashBot` in `packages/engine`
- `useMe` in `apps/web/src/api.ts`

## Done when

- [ ] The line changes when you type, and changes back when you undo.
- [ ] It is right after submitting, without a reload.

## Good to know

`hashBot` is async. Make sure an old answer cannot replace a newer one.
