---
title: Save a match as a video
labels: medium, area: web
---

People share videos, not links. A clip of a win would bring new players.

## What to do

1. Add **Save video** to the player. It makes a WebM or MP4 in the browser and downloads it.
2. Draw each frame with `drawMatch` at a fixed step, so the clip is smooth on a slow phone too.
3. Show progress and allow cancelling.

## Where

- `apps/web/src/Player.tsx`
- `games/snake-royale/src/renderer.ts` draws any moment from the states alone
- New file `apps/web/src/video.ts`, loaded only when needed

## Done when

- [ ] Nothing is uploaded and no server is used.
- [ ] A match of 100 turns takes less than 30 seconds on a normal laptop.
- [ ] Where the browser cannot do it, the button is not there.

## Good to know

Start with `WebCodecs`. `MediaRecorder` with `canvas.captureStream()` is simpler but records in real time. If you need a small library to write the file, name it here first.
