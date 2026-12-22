---
title: Keep old replays watchable when the rules change
labels: hard, area: engine
---

A replay only plays on the exact rules that made it. Each new map changes the version, and then every older replay, including people's shared best wins, stops with an error. This has to be solved before the first public season.

## What to do

1. Compare ways to do it. For example: keep old versions of the rules in the repository, separate "adds a map" from "changes a rule", or store the states of ranked matches.
2. Post your comparison and your choice here, then build it.

## Where

- `playReplay` in `packages/engine/src/match.ts`
- `version` and `init` in `games/snake-royale/src/rules.ts`
- `apps/web/src/arena.ts`

## Done when

- [ ] A replay made with today's 1.0.0 still plays after a map was added. A test keeps such a file.
- [ ] Edited replays are still refused.
- [ ] Adding a map stays easy for a beginner.
- [ ] The guides and `AGENTS.md` describe the new way.

## Good to know

Free storage is 10 GB and a match is about 70 turns. Do the sums before you choose to store states.

**This one needs a plan.** Comment `/take`, post how you want to build it, and wait for an OK before you write much code.
