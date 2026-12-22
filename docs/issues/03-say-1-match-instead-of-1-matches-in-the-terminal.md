---
title: Say "1 match" instead of "1 matches" in the terminal
labels: easy, area: runner, good first issue
---

`pnpm match my-bots/snake.js` ends with `1 matches, 85 turns on average`. A tiny fix, and a good way to learn how the project is set up.

## What to do

1. Print `1 match` for one, and `2 matches` for more.
2. When some matches were void, add how many, because they are left out of the count today without a word.

## Where

- The last lines of `packages/runner/src/cli.ts`

## Done when

- [ ] `pnpm match` and `pnpm match --games 5` both read correctly.
