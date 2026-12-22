---
title: Save your bot as a file, and open one
labels: easy, area: web, good first issue
---

Your code only lives in this browser. If you clear it, the bot is gone. People also want to move a bot to another computer.

## What to do

1. Add **Save code**, which downloads `my-snake.js`.
2. Add **Open file**, which loads a `.js` file into the editor. Ask first, like **Start over** does.
3. Refuse files over 100 KB with a clear message.

## Where

- `apps/web/src/Play.tsx`. `save()` downloads a replay the same way

## Done when

- [ ] Saving and opening again gives exactly the same code, also with Hindi or emoji in a comment.
- [ ] The row of buttons still looks tidy at 360 pixels.
