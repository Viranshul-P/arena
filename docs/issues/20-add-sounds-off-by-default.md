---
title: Add sounds, off by default
labels: medium, area: web
---

Eating, a knockout and the falling floor should be fun to hear.

## What to do

1. Make short sounds in code with the Web Audio API, so no audio files are needed.
2. Add a sound button to the player's controls. It starts off, and the choice is remembered.
3. Stay silent while someone drags the slider. At 4x speed it must not become noise.

## Where

- New file `apps/web/src/sound.ts`
- `apps/web/src/Player.tsx`

## Done when

- [ ] The landing page makes no sound.
- [ ] The button has a name for screen readers and says whether sound is on.
- [ ] It works in Chrome, Firefox and Safari, or the pull request says what could not be tested.

## Good to know

Compare two neighbouring states to find out what happened: `length`, `kills`, `death` and `safe`.
