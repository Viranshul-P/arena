---
title: Jump from a message to its turn, and see what the bot saw
labels: medium, area: web
---

"From your bot" lists strikes and `console.log` lines with their turn. To understand one, you have to drag the slider to that turn by hand and guess what the bot was given.

## What to do

1. Make the turn number a button that takes the board to that turn and pauses.
2. Show the observation your bot got on the current turn as formatted JSON, closed by default.

## Where

- `apps/web/src/Play.tsx` for the messages
- `apps/web/src/Player.tsx` for the position
- `snakeRoyale.observe(state, 0)` gives the observation

## Done when

- [ ] It also works when the match has already ended.
- [ ] Playing a match stays smooth while the JSON is closed.
- [ ] There is an e2e test for the jump.
