---
title: Spot bots that team up
labels: hard, area: runner
---

Snake Royale has four players. Two bots of the same person, or of friends, can protect each other and share the profit.

## What to do

1. Build a command that reads the replays of a season and lists pairs that do better together than chance allows.
2. Say how sure it is. A few matches prove nothing.
3. It only reports. A person decides.

## Where

- New file in `packages/runner/src`
- `playReplay` in `packages/engine` gives every state
- `match_players` in the database says who met whom

## Done when

- [ ] A test builds two bots that team up, plays them among honest ones, and the pair is found.
- [ ] In 20 seasons of honest bots, at most one pair is reported by mistake. Post the numbers.
- [ ] The report links to the matches that look worst.

## Good to know

Bots cannot talk, but they can recognise each other by their first moves. Good signs: rarely attacking each other, and placing first and second together far too often.

**This one needs a plan.** Comment `/take`, post how you want to build it, and wait for an OK before you write much code.
