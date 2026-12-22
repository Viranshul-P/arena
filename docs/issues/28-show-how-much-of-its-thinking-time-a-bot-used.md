---
title: Show how much of its thinking time a bot used
labels: medium, area: sandbox
---

"Took too long" comes as a surprise. Players cannot see that their bot was at 90% of its limit ten turns earlier.

## What to do

1. Report the ticks each bot used per turn, next to `logs` in the match report.
2. On the play page show the highest value as a percentage, and warn above 70%.
3. Leave it out of the replay file, so old replays stay valid.

## Where

- `enter` and `ticksLeft` in `packages/sandbox/src/bot.ts`
- `BotReply` and `runMatch` in `packages/engine/src/match.ts`
- `apps/web/src/Play.tsx`

## Done when

- [ ] The number is the same on every run with the same seed, and a test checks that.
- [ ] All hashes in the tests stay the same.

## Good to know

Read the comment on `turnTicks` first. A tick is about 10,000 steps, so small bots use 0. Say so in the text instead of showing a strange zero.
