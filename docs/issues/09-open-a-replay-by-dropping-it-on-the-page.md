---
title: Open a replay by dropping it on the page
labels: easy, area: web, good first issue
---

The replay page only has a button. Dropping a file is what most people try first.

## What to do

1. Accept a file dropped anywhere on the replay page.
2. Show clearly that the page will take it while the file hovers over it.

## Where

- `open(file)` in `apps/web/src/Replay.tsx` already does the work

## Done when

- [ ] Dropping a good file plays it, and a wrong file shows the same message as the button does.
- [ ] Dropping text or several files does not break the page.
- [ ] The button still works with a keyboard.
