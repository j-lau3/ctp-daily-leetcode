# ctp-daily-leetcode

A Discord bot for learning LeetCode patterns, one topic a week:

| Day | Post | Time to solve it |
| --- | --- | --- |
| Monday | A short lesson and an easy problem | 1 day |
| Tuesday | A medium problem | 2 days |
| Thursday | A hard problem | 3 days |
| Sunday | Review | |

- **The lesson** explains the idea, how to spot it, and a worked example with a Python template.
- **Each problem** has a hint behind a spoiler and a discussion thread. Late solves count.
- **Three buttons** say how it went: ✅ Solved, 🤝 Solved with help, 🧱 Stuck. Pressing another one switches, pressing the same one takes it back. Solvers are named; for Stuck only the number shows.
- **Streaks** count posts in a row that someone marked, Stuck included, because trying is what counts.
- **The review** has the week's results, what to remember, and a problem from an earlier week with its pattern hidden, to guess. It picks the one that gave people the most trouble.

| Command | Who | What it does |
| --- | --- | --- |
| `/topic` | everyone | Requests a topic for an upcoming week |
| `/queue` | everyone | Shows the topics coming up |
| `/setup` | Manage Server | Posts in this channel. Optional: `hour` (New York time, default 9) and `role` to ping |

Requested topics go before the rotation, one a week, oldest first; then the rotation carries on where it left off. Each member has one waiting request at a time (asking again changes it), and a topic is only queued once.

## Setup

It runs as a Cloudflare Worker, which the free plan covers, so there's no server to look after.

1. **Create the bot.** [Discord Developer Portal](https://discord.com/developers/applications) → **New Application** → **Bot** → **Reset Token** → copy the token.
2. **Deploy it.** [Cloudflare dashboard](https://dash.cloudflare.com) → **Workers & Pages** → **Create application** → **GitHub** → pick this repo → keep the name `ctp-daily-leetcode` → **Save and Deploy**.
3. **Give it the token.** In the Worker: **Settings** → **Variables and Secrets** → add a **Secret** named `DISCORD_BOT_TOKEN`.
4. **Connect it.** Open `https://ctp-daily-leetcode.<your subdomain>.workers.dev/install` (the Worker's page shows the address), then follow the link to add the bot to your server.
5. In the channel for the posts, run `/setup`. The bot introduces itself right away and the first week starts on Monday. Running it again later only changes the settings.

After that, a push to `main` deploys by itself. Open `/install` again only after changing the commands or categories. The bot shows as offline in the member list; it works anyway, because Discord calls it when someone uses a command.

If a post fails partway, the bot carries on from there 15 minutes later. If it has lost access to the channel, it tries again the next day.

## The topics and problems

The 17 categories come from the usual study lists: [NeetCode 150](https://neetcode.io/practice/practice/neetcode150) (which also covers Blind 75), except that its Arrays & Hashing is split into Array / String and Hash Map / Set, as in [LeetCode 75](https://leetcode.com/studyplan/leetcode-75/). Advanced Graphs is part of Graphs, and 1-D and 2-D Dynamic Programming are one, because two of those have no easy problems. The lists have too few easy and hard problems to fill every week, so other LeetCode problems fill the gaps.

Every category first gets one week, which takes 17 weeks, starting with the most common ones. After that, common ones come up more often. Out of 28 weeks:

- 3 times: Array / String, Hash Map / Set
- twice: Two Pointers, Sliding Window, Stack, Binary Search, Linked List, Trees, Graphs
- once: Tries, Heap, Backtracking, Dynamic Programming, Greedy, Intervals, Math & Geometry, Bit Manipulation

Each time a category comes up it moves on to its next three problems. The three are picked to go together: the easy one uses the lesson's idea, and the medium and hard each take it a step further.

To change them, edit `problems.json`: each category has its `weight`, how to spot it (`spot_it`) and its `weeks`, most important first. A week has an easy, a medium and a hard problem with their hints, and the `connection` between them, which Sunday's review reveals. If you can't write that in a sentence or two, the three don't belong together. `npm run check` (also run on every PR) confirms each problem exists, is free, has the right difficulty and carries one of the category's LeetCode `tags`. The lessons are in `src/lessons.js`, and a test runs their Python.

## Locally

```sh
npm ci
npm test         # includes the bot running against a stand-in for Discord
npm run check    # problems.json against LeetCode
```
