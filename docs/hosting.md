# Hosting limits

Checked against the official docs on 2026-12-22. Check again before relying on a number.

## GitHub Actions is not the ladder's main runner

[GitHub's terms](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features#actions) say hosted runners should not be used for activity unrelated to producing, testing, deploying or publishing the repository's software. Playing nightly matches for a site's users is hard to fit into that, and the penalty can be a disabled repository or a suspended account. Tests and small demo rounds are fine. The real ladder should run on a machine we control.

## Cloudflare free plan

| Limit | Value | What it means here |
| --- | --- | --- |
| [Worker CPU time](https://developers.cloudflare.com/workers/platform/limits/) | 10 ms per request | No matches, ratings or image rendering in the API. The runner does them |
| Worker requests | 100,000 a day | Leaderboards should be cacheable |
| Queries to other services | 50 per request | Results are uploaded in batches |
| [D1 rows written](https://developers.cloudflare.com/d1/platform/pricing/) | 100,000 a day, and each index adds one | Store one row per match, and the replay itself in R2 |
| D1 rows read | 5 million a day | Every query needs an index |

## When a match is void

Ticks stop loops at the same step everywhere, but some built-ins do a lot of work in one tick. A bot that stalls that way, or breaks the sandbox itself, voids the match. The outcome names the bot, so the ladder must count it as a loss for that bot. Otherwise losing bots could stall on purpose.
