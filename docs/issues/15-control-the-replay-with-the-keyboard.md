---
title: Control the replay with the keyboard
labels: easy, area: web, good first issue
---

Watching a match again and again is easier with keys, like in a video player.

## What to do

1. Space plays and pauses. The left and right arrows go one turn back and forward.
2. Keys must do nothing while someone types in the editor, a text box or a list, and Space on a button must still press that button.
3. Write the keys down where players find them.

## Where

- `togglePlay` and `seek` in `apps/web/src/Player.tsx`

## Done when

- [ ] A test in `apps/web/e2e/arena.spec.ts` steps through turns with the arrows, and types a space in the editor without stopping the match.

## Good to know

Listen on the player's own `div`, not on the whole window. That solves most of the second point.
