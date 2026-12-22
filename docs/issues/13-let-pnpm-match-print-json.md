---
title: Let pnpm match print JSON
labels: easy, area: runner, good first issue
---

The win table is nice to read, but hard to use in a script that compares twenty versions of a bot.

## What to do

1. Add `--json`. It prints one JSON object and nothing else: seats with bot name and wins, matches played, void matches, average turns, and the first seed.
2. Mention it in the help text.

## Where

- `packages/runner/src/cli.ts`

## Done when

- [ ] `pnpm --silent match starter flood --games 10 --json` prints something that `JSON.parse` accepts.
- [ ] Without `--json` the output stays the same.
