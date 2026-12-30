# ctp-daily-leetcode

Posts [LeetCode's daily challenge](https://leetcode.com/problemset/) into a Discord channel, once per problem: the link, difficulty, acceptance rate, topics (behind a spoiler) and a countdown to the next one.

## Setup

1. In the Discord channel: **Edit Channel → Integrations → Webhooks → New Webhook**, then **Copy Webhook URL**.
2. In this repo: **Settings → Secrets and variables → Actions → New repository secret**, named `LEETCODE_WEBHOOK_URL`, with that URL.
   Optional, on the **Variables** tab: `LEETCODE_PING_ROLE_ID`, the role to ping.
3. **Actions → LeetCode to Discord → Run workflow** to post today's problem now. `dry_run` only prints; `force` posts again.

The problem changes at 00:00 UTC (7 or 8 p.m. in New York), and the first scheduled run after that posts it. GitHub often starts scheduled runs hours late, so the time varies from day to day. `last_posted.txt` (committed by the workflow) remembers the last date sent.

## Locally

```sh
python3 leetcode_to_discord.py --dry-run     # preview today's problem
python3 -m unittest discover -s tests
```

No dependencies beyond Python 3.10+.
