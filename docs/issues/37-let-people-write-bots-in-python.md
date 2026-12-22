---
title: Let people write bots in Python
labels: hard, area: sandbox
---

Many students know Python and no JavaScript. This would open Arena to them.

## What to do

1. Compare Pyodide with smaller choices such as MicroPython built for WebAssembly: download size, memory, start time, and above all **whether a bot can be stopped after a fixed amount of work**.
2. Post what you measured, then build a second kind of `SandboxedBot`.

## Where

- `SandboxedBot` in `packages/sandbox/src/bot.ts` is the interface to fill
- `BotSource` in `packages/sandbox/src/match.ts` needs a language
- Later: `apps/web/src/Editor.tsx`, and a column in the `versions` table

## Done when

- [ ] A Python bot passes the same kind of tests as `packages/sandbox/test/sandbox.test.ts`: endless loop, memory, no network, no files, same dice and clock.
- [ ] The same seed gives the same match in Chrome, Firefox, Safari and Node.
- [ ] People who write JavaScript do not download anything extra.

## Good to know

Two traps. Pyodide gives Python a way into the page through `import js`, which must be closed. And stopping by the clock is not good enough, because then a slow computer changes who wins.

**This one needs a plan.** Comment `/take`, post how you want to build it, and wait for an OK before you write much code.
