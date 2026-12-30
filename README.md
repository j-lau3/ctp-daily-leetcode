# ctp-daily-leetcode

Posts three LeetCode problems a day into a Discord channel: an easy, a medium and a hard, all from the same category, so people start to recognize the pattern. Each post names the pattern, says how to spot it and encourages trying all three.

The 16 categories are the ones [NeetCode 150](https://neetcode.io/practice/practice/neetcode150) uses, which also cover Blind 75. Two of its 18 have no easy problems, so Advanced Graphs is part of Graphs, and 1-D and 2-D Dynamic Programming are one. Those lists have too few easy and hard problems to fill every day, so other LeetCode problems fill the gaps.

One category comes up each day in turn. Each time it comes round it moves on to its next three problems, so mediums and hards don't repeat for 80 days. Easy ones repeat sooner where there are few to choose from: Tries after 32 days, Backtracking after 48, Intervals after 64.

## Setup

1. In the Discord channel: **Edit Channel → Integrations → Webhooks → New Webhook**, then **Copy Webhook URL**.
2. In this repo: **Settings → Secrets and variables → Actions → New repository secret**, named `LEETCODE_WEBHOOK_URL`, with that URL.
   Optional, on the **Variables** tab: `LEETCODE_PING_ROLE_ID`, the role to ping.
3. **Actions → LeetCode to Discord → Run workflow** to post today's problems now. `dry_run` only prints; `force` posts again.

A new day starts at midnight in New York, and the first scheduled run after that posts. GitHub often starts scheduled runs hours late, so the time varies from day to day. `last_posted.txt` (committed by the workflow) remembers the last date sent.

## Changing the problems

`problems.json` holds the categories in rotation order, each with its hint (`spot_it`) and problems. Add, swap or reorder freely; reordering or adding a category shifts which one comes up on a given day. `--check` (also run on every PR) confirms each problem exists, is free, has the right difficulty and carries one of the category's LeetCode `tags`.

## Locally

```sh
python3 leetcode_to_discord.py --dry-run     # preview today's message
python3 leetcode_to_discord.py --check       # check problems.json against LeetCode
python3 -m unittest discover -s tests
```

No dependencies beyond Python 3.10+.
