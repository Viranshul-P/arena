# Hosting limits

Checked against the official docs on 2026-12-22. Check again before relying on a number.

## GitHub Actions is not the ladder's main runner

[GitHub's terms](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features#actions) say hosted runners should not be used for activity unrelated to producing, testing, deploying or publishing the repository's software. Playing nightly matches for a site's users is hard to fit into that, and the penalty can be a disabled repository or a suspended account. Tests and small demo rounds are fine. The real ladder should run on a machine we control.

## Cloudflare free plan

| Limit | Value | What it means here |
| --- | --- | --- |
| R2 | 10 GB | Activating R2 goes through a checkout, even for the free amount |
| D1 size | 500 MB per database | Match rows are small, but old seasons will need clearing out one day |
| [Worker CPU time](https://developers.cloudflare.com/workers/platform/limits/) | 10 ms per request | No matches, ratings or image rendering in the API. The runner does them |
| Worker requests | 100,000 a day | Leaderboards should be cacheable |
| Queries to other services | 50 per request | Results are uploaded in batches |
| [D1 rows written](https://developers.cloudflare.com/d1/platform/pricing/) | 100,000 a day, and each index adds one | Store one row per match, and the replay itself in R2 |
| D1 rows read | 5 million a day | Every query needs an index |

## Running the ladder

Run this once a night on a machine you control, from cron or Task Scheduler:

```
pnpm --filter @arena/runner ladder run --url https://your-site
```

It needs `ARENA_LADDER_TOKEN` in its environment. The round is named after the date, so running it twice, or again after a crash, cannot count twice. An unfinished older round is finished first.

The same work can be split so that the part running strangers' code holds no token: `plan` writes `round.json`, `play` turns it into `results.json`, and `upload` checks and sends that. `play` refuses to start if it can see the token.

`upload` replays every match through the game's rules and checks the seed, players and hashes, so results that break the rules are refused. It cannot tell whether a bot really chose those moves. If someone took over the machine running `play`, they could submit legal but invented matches.

To look for copied bots, run `plan` and then:

```
pnpm --filter @arena/runner ladder copies
```

It reads `round.json` and lists the pairs of bots that look alike, with the matching lines. It runs no bot and changes nothing. Code from the starter, the house bots and [the first bot guide](first-bot.md) does not count. Alike is not proof, so a person decides. The report shows players' code: never publish it.

To check a finished season for pairs that place first and second together far more often than match strength predicts:

```
pnpm --filter @arena/runner ladder collusion --url https://your-site --season 1 --temperature 0.75
```

It needs `ARENA_LADDER_TOKEN` in its environment to read the protected `GET /api/ladder/seasons/:season/matches` endpoint (redirects are refused so the token cannot leave the configured origin). Public replays are fetched without the token, size-capped while streaming, and validated with `parseReplay` and `playReplay`. No bot code is executed, and no accounts, ratings, or matches are modified.

Options: `--min-matches 8`, `--alpha 0.05`, `--temperature 1` (evaluated frozen value: `0.75`), `--json`, `--show-insufficient`, or `--input bundle.json` for offline inspection without a token.

The report only exposes numeric participant IDs and kinds (never bot source code, code hashes, logins, or strikes), plus links to the most surprising matches. The detector combines two signals with Bonferroni correction inside each pair and Holm-Bonferroni across eligible pairs:

1. Strict joint 1st-and-2nd finishes conditioned on four-player match composition using pre-round OpenSkill ratings as an approximate Plackett-Luce / Poisson-Binomial model.
2. Mutual opportunity-adjusted attack avoidance (Intersection-Union Test over both directed one-sided tie-corrected Mann-Whitney U tests comparing per-match hostile-move rates in matches **with** the partner vs matches **apart** from the partner, requiring `minAttackMatches = 6` matches per side).

Limitations: adjusted p-values are model-based false-alarm bounds under an approximate null hypothesis; they are **not** probabilities of cheating, and multiple-testing correction cannot compensate for a misspecified model. Disjoint match groups reduce turn-level pseudoreplication and same-match cross-target correlation, but do **not** guarantee full independence or eliminate all opponent-context bias (such as matchmaking-driven lobby differences between matches together vs apart). Round-level dependence (shared frozen snapshots) is reported descriptively (`affectedRounds`, `maxMatchesInRound`) rather than modeled inside the test. The Mann-Whitney test assumes approximate exchangeability of match-level rates under the null and uses a continuity-corrected normal tail approximation. One-sided feeding/sacrificing is outside the mutual IUT test.

Together-vs-apart placement lift, kill attribution, round counts, optional leave-pair-out sensitivity (`--lpo`), and bot version changes are shown as context. To reproduce calibration and evaluation checks:

```
pnpm --filter @arena/runner collusion-sim --mode calibrate --detector combined --rounds 12 --seasons 5
pnpm --filter @arena/runner collusion-sim --mode positive --detector combined --rounds 12 --seasons 3
pnpm --filter @arena/runner collusion-sim --mode evaluate --detector combined --rounds 12 --seasons 20 --temperature 0.75 --allow-final-eval
```

[`ladder.yml`](../.github/workflows/ladder.yml) does the three steps on GitHub Actions. It is off by default, has never been run, and refuses to work in a public repository: anyone signed in to GitHub can download a public repository's artifacts, and these hold players' code. Read the terms above first.

## Going live

None of this has been done yet.

1. Create a D1 database and an R2 bucket and put their ids in `apps/api/wrangler.jsonc`.
2. Create a GitHub OAuth app with the callback `https://your-site/api/auth/callback`.
3. Set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET` and `LADDER_TOKEN` with `wrangler secret put`. Use long random values for the last two. Never set `DEV_LOGIN`.
4. Build the site, apply the migrations with `--remote`, and deploy.


## Social sharing preview

Set VITE_SITE_URL to the public HTTPS site origin without a trailing slash before building.

    VITE_SITE_URL=https://your-site.example pnpm build

Vite uses this value to generate the absolute Open Graph image URL.
The preview shows a real Snake Royale match generated with seed 42.

## When a match is void

Ticks stop loops at the same step everywhere, but some built-ins do a lot of work in one tick. A bot that stalls that way, or breaks the sandbox itself, voids the match. The outcome names the bot, so the ladder must count it as a loss for that bot. Otherwise losing bots could stall on purpose.
