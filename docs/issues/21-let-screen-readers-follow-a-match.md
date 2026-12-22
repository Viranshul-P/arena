---
title: Let screen readers follow a match
labels: medium, area: web
---

The board is a canvas, so for a blind player a match is silent. The line under the board already says what happened, but nothing reads it out.

## What to do

1. Announce deaths, the falling floor and the result with a polite live region.
2. Do not announce every turn.
3. Offer a text list of the whole match: turn, event, snakes left.

## Where

- `apps/web/src/Player.tsx`
- `describeDeath` in `games/snake-royale/src/describe.ts`

## Done when

- [ ] You tried it with a real screen reader (NVDA, VoiceOver or TalkBack) and describe in the pull request what it said.
- [ ] The landing page, which plays by itself, stays quiet.
