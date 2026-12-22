---
title: Make "Run 20" faster by playing matches side by side
labels: medium, area: web
---

**Run 20** plays one match after another in one worker. Most laptops and phones could play several at once.

## What to do

1. Use a small pool of `MatchHost`s: at most `navigator.hardwareConcurrency - 1`, never more than 4.
2. Close the extra workers when it is done.
3. Say how the wins were spread: how often first, second, third and fourth.

## Where

- `practise` in `apps/web/src/Play.tsx`
- `host` in `apps/web/src/arena.ts`
- `pool` in `packages/runner/src/ladder.ts` shows a simple way to share work

## Done when

- [ ] Before and after times are in the pull request, with the device.
- [ ] If one match fails, the player sees the message and no worker is left running.

## Good to know

Four bots can use up to 128 MB per match, so the limit of 4 matters on phones.
