# Contributing to Arena

Thank you for helping! You do not need any account except GitHub, and no paid tools or keys. Everything runs on your own computer.

## Your first pull request

1. **Pick an issue** that nobody is assigned to. [Good first issues](../../issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22+no%3Aassignee) are the easiest. [Start here](../../issues/41) lists every task by difficulty.
2. **Claim it.** Comment `/take`, alone on its line. You are assigned within a minute.
3. **Get the code.** Fork the repository, then:

   ```
   git clone https://github.com/<your-username>/arena
   cd arena
   pnpm install
   pnpm dev
   ```

   You need Node 22.13 or newer. If `pnpm` is missing, run `npm install --global pnpm`. Open http://localhost:5173 and play a match.

4. **Make a branch:** `git checkout -b feat/12-short-name`
5. **Make the change.** The issue names the files and says how to know you are done.
6. **Test it:** `pnpm check`. If you changed the site, also look at it on a narrow window.
7. **Open a pull request** that starts with `Closes #<issue number>`.

The checks on your first pull request wait until a maintainer starts them. That is normal, and you do not need to do anything.

Stuck? Ask on the issue. No question is too small.

## After your first one

Please come back! When a pull request is merged you have a free place for the next issue, and the medium and hard ones are easier once you know the code.

⭐ If you enjoy Arena, [star the repository](https://github.com/Viranshul-P/arena). It helps other players and contributors find it. It is optional, and every pull request is reviewed the same way with or without it.

## Pick by what you like

| You like | Start with |
| --- | --- |
| Playing | [Make your first bot](docs/first-bot.md), then a house bot issue |
| Drawing levels | A map. It is a picture made of text in `games/snake-royale/src/maps.ts`. Add new ones; never change one that is there |
| Websites | Issues labelled `area: web` |
| Servers and databases | Issues labelled `area: api` |
| Game design | [Add a new game](docs/new-game.md) |
| How things work inside | Issues labelled `area: sandbox` and `area: engine` |

[AGENTS.md](AGENTS.md) is a one-page map of the code, with the rules every change must follow. Read it before a medium or hard issue.

## Difficulty

| Label | What to expect | Time |
| --- | --- | --- |
| `easy` | One or two files. The issue tells you exactly what to do | 1 to 3 hours |
| `medium` | Three to five files, with tests | Half a day to a day |
| `hard` | You help decide how it works. **Comment your plan first and wait for an OK** | Several days |

## Fair play

- Hold **2 issues** at most, and take one only when you are ready to start.
- Cannot finish? Comment `/release`. That is completely fine.
- After **7 days** without news we may ask you, and then give the issue to someone else.
- Please do not open a pull request for an issue that belongs to someone else.
- Want something that is not in the list? Open an issue first, so your work is not wasted.

## What we look for

- It does one thing: what the issue asks.
- It has tests, also for what should *not* happen. If you changed how something looks, add a screenshot.
- Commits are small and say what changed: `feat(web): add a mute button`, `fix(api): ...`, `docs: ...`.
- Text on the site is short and plain. Say what happened and what to do next.

## Using AI tools

AI tools are welcome, and [AGENTS.md](AGENTS.md) is written for them. But the pull request is **yours**: read every line, run the tests, and be ready to explain it. Name the tool in the description. We close pull requests with invented code or failing tests.

Be kind: we follow a [Code of Conduct](CODE_OF_CONDUCT.md).
