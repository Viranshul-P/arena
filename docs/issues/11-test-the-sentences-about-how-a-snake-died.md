---
title: Test the sentences about how a snake died
labels: easy, area: game, good first issue
---

`describeDeath` writes lines such as "You ran into Glutton". It has no tests, and grammar bugs were found there before.

## What to do

1. Test all six causes of death with a normal name.
2. Test the ones that also have to read well when the name is `You`.

## Where

- `games/snake-royale/src/describe.ts`
- New file `games/snake-royale/test/describe.test.ts`

## Done when

- [ ] Adding a new cause without a sentence for it makes a test or the type check fail.
- [ ] `pnpm test` passes.
