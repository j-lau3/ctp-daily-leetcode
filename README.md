# ctp-daily-leetcode

A Discord bot that posts three LeetCode problems a day: an easy, a medium and a hard, all from the same category, so people start to recognize the pattern. Each post names the pattern, says how to spot it and encourages trying all three.

| Command | Who | What it does |
| --- | --- | --- |
| `/topic` | everyone | Puts a topic in the queue |
| `/queue` | everyone | Shows what's coming up |
| `/setup` | Manage Server | Posts daily in this channel. Optional: `hour` (New York time, default 9) and `role` to ping |

Requested topics go out before the rotation, one a day, oldest first; then the rotation carries on where it left off. Each member has one waiting request at a time (asking again changes it), and a topic is only queued once.

## Setup

It runs as a Cloudflare Worker, which the free plan covers, so there's no server to look after.

1. **Create the bot.** [Discord Developer Portal](https://discord.com/developers/applications) → **New Application** → **Bot** → **Reset Token** → copy the token.
2. **Deploy it.** [Cloudflare dashboard](https://dash.cloudflare.com) → **Workers & Pages** → **Create application** → **GitHub** → pick this repo → keep the name `ctp-daily-leetcode` → **Save and Deploy**.
3. **Give it the token.** In the Worker: **Settings** → **Variables and Secrets** → add a **Secret** named `DISCORD_BOT_TOKEN`.
4. **Connect it.** Open `https://ctp-daily-leetcode.<your subdomain>.workers.dev/install` (the Worker's page shows the address), then follow the link to add the bot to your server.
5. In the channel for the daily posts, run `/setup`. The first problems go out right away.

After that, a push to `main` deploys by itself. Open `/install` again only after changing the commands or categories. The bot shows as offline in the member list; it works anyway, because Discord calls it when someone uses a command.

If a post fails, the bot tries again every 15 minutes. If it has lost access to the channel, it tries again the next day.

## The problems

The 16 categories are the ones [NeetCode 150](https://neetcode.io/practice/practice/neetcode150) uses, which also cover Blind 75. Two of its 18 have no easy problems, so Advanced Graphs is part of Graphs, and 1-D and 2-D Dynamic Programming are one. Those lists have too few easy and hard problems to fill every day, so other LeetCode problems fill the gaps.

One category comes up each day in turn, 16 days a round. Every time one comes up it moves on to its next three problems, so mediums and hards don't repeat for five rounds (80 days). Easy ones repeat sooner where there are few to choose from: Tries after two rounds, Backtracking after three, Intervals after four.

To change them, edit `problems.json`: categories in rotation order, each with its hint (`spot_it`) and problems. `npm run check` (also run on every PR) confirms each problem exists, is free, has the right difficulty and carries one of the category's LeetCode `tags`.

## Locally

```sh
npm ci
npm test         # includes the bot running against a stand-in for Discord
npm run check    # problems.json against LeetCode
```
