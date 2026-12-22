---
title: Keep several bots side by side
labels: medium, area: web
---

There is one editor and one saved bot. Trying a wild idea means losing the good version, or copying code around.

## What to do

1. Let players keep up to 10 named bots in this browser: add, rename, copy, delete.
2. Let them pick one of their own bots as an opponent, so they can test new against old.

## Where

- `apps/web/src/storage.ts`
- `apps/web/src/Play.tsx`

## Done when

- [ ] The code people already have under `arena.code` turns into their first bot. Nobody loses anything.
- [ ] Deleting asks first.
- [ ] It works at 360 pixels and with a keyboard.
- [ ] There is an e2e test for the move from the old storage.
