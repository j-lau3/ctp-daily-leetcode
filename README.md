# ctp-daily-leetcode

A Discord bot for learning LeetCode patterns. Every Monday, Wednesday and Friday it posts an easy, a medium and a hard problem from the same category, so people start to recognize the pattern. The post names the pattern, says how to spot it and encourages trying all three.

- **Each problem is its own message**, with a hint behind a spoiler, a discussion thread and a **Solved** button. The message shows who solved it; pressing again takes it back.
- **Streaks** count posts in a row with at least one problem solved, so days without a post don't matter. Solving an older problem still counts for its day.
- **Sunday is review day**: a recap of the week, then the easy, medium and hard that the fewest people solved, each from a different category if possible. The pattern is hidden, so you have to name it. It needs three posts to look back on.

| Command | Who | What it does |
| --- | --- | --- |
| `/topic` | everyone | Puts a topic in the queue |
| `/queue` | everyone | Shows what's coming up |
| `/setup` | Manage Server | Posts in this channel. Optional: `days`, `hour` (New York time, default 9) and `role` to ping |

Requested topics go out before the rotation, one per post, oldest first; then the rotation carries on where it left off. Each member has one waiting request at a time (asking again changes it), and a topic is only queued once.

## Setup

It runs as a Cloudflare Worker, which the free plan covers, so there's no server to look after.

1. **Create the bot.** [Discord Developer Portal](https://discord.com/developers/applications) → **New Application** → **Bot** → **Reset Token** → copy the token.
2. **Deploy it.** [Cloudflare dashboard](https://dash.cloudflare.com) → **Workers & Pages** → **Create application** → **GitHub** → pick this repo → keep the name `ctp-daily-leetcode` → **Save and Deploy**.
3. **Give it the token.** In the Worker: **Settings** → **Variables and Secrets** → add a **Secret** named `DISCORD_BOT_TOKEN`.
4. **Connect it.** Open `https://ctp-daily-leetcode.<your subdomain>.workers.dev/install` (the Worker's page shows the address), then follow the link to add the bot to your server.
5. In the channel for the posts, run `/setup`. The first problems go out right away, whatever the day. Running it again later only changes the settings.

After that, a push to `main` deploys by itself. Open `/install` again only after changing the commands or categories. The bot shows as offline in the member list; it works anyway, because Discord calls it when someone uses a command.

If a post fails partway, the bot carries on from there 15 minutes later. If it has lost access to the channel, it tries again the next day.

## The problems

The 17 categories come from the usual study lists: [NeetCode 150](https://neetcode.io/practice/practice/neetcode150) (which also covers Blind 75), except that its Arrays & Hashing is split into Array / String and Hash Map / Set, as in [LeetCode 75](https://leetcode.com/studyplan/leetcode-75/). Advanced Graphs is part of Graphs, and 1-D and 2-D Dynamic Programming are one, because two of those have no easy problems. The lists have too few easy and hard problems to fill every post, so other LeetCode problems fill the gaps.

Common categories come up more often. Out of 28 posts (a little over nine weeks at three a week):

- 3 times: Array / String, Hash Map / Set
- twice: Two Pointers, Sliding Window, Stack, Binary Search, Linked List, Trees, Graphs
- once: Tries, Heap, Backtracking, Dynamic Programming, Greedy, Intervals, Math & Geometry, Bit Manipulation

Each time a category comes up it moves on to its next three problems, so apart from reviews and requests, no problem repeats for at least 56 posts.

To change them, edit `problems.json`: each category has its `weight`, how to spot it (`spot_it`) and its problems with their hints. `npm run check` (also run on every PR) confirms each problem exists, is free, has the right difficulty and carries one of the category's LeetCode `tags`.

## Locally

```sh
npm ci
npm test         # includes the bot running against a stand-in for Discord
npm run check    # problems.json against LeetCode
```
