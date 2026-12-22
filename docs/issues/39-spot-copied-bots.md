---
title: Spot copied bots
labels: hard, area: runner
---

A strong bot gets shared, and suddenly twenty people climb with it. The table stops meaning anything.

## What to do

1. Build a command that compares the code of all entrants and lists pairs that are suspiciously alike, with a score and the matching parts.
2. Renamed variables, new comments and different spacing must not fool it.
3. It only reports. A person decides.

## Where

- New file in `packages/runner/src`
- `planLadder` in `packages/runner/src/ladder.ts` already fetches every entrant's code

## Done when

- [ ] Tests with made-up pairs: exact copy, renamed copy, two different bots with the same idea, and two bots that both grew out of `starter.js`. The last two are not reported.
- [ ] 500 bots take less than a minute.
- [ ] It never runs the code, and nothing about it appears on the public site.

## Good to know

Look up winnowing, the idea behind MOSS. Remove the starter's own code before you compare.

**This one needs a plan.** Comment `/take`, post how you want to build it, and wait for an OK before you write much code.
