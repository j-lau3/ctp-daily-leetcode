// The Discord bot: three LeetCode problems at a time from one category, with a request queue,
// "Solved" buttons and a weekly review. Discord calls POST /discord for each command and
// button; each server's Durable Object keeps its data and wakes itself up every day to see if there's something to post.
import { DurableObject } from "cloudflare:workers";
import { api, install, missingPermissions, verify } from "./discord.js";
import {
  addRequest, advance, dailyMessages, dayKind, DEFAULT_SCHEDULE, describeQueue, LEVELS, newState, newYork, nextAt,
  pickReview, reviewMessages, SCHEDULES, solvedParts, streak, upNext,
} from "./pattern.js";

const RETRY = 15 * 60_000;
const EPHEMERAL = 64;
const WEEK_IN_MINUTES = 10080; // how long a quiet thread stays in the channel list
const NOT_SET_UP = "Not set up yet: someone with Manage Server needs to run `/setup` in the channel for the posts.";

export class Server extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS posts (day TEXT, level TEXT, slug TEXT, topic TEXT, review INTEGER, PRIMARY KEY (day, level));
      CREATE TABLE IF NOT EXISTS solves (day TEXT, level TEXT, user TEXT, PRIMARY KEY (day, level, user));`);
  }

  now() {
    return Date.now();
  }

  async load() {
    return { ...newState(), ...(await this.ctx.storage.get("state")) };
  }

  // --- Commands ---

  async setup(channel, schedule, hour, role) {
    const before = await this.load();
    await this.ctx.storage.put("state", { ...before, channel, days: SCHEDULES[schedule], hour, role });
    await this.ctx.storage.setAlarm(nextAt(this.now(), hour));
    // The very first problems go out right away. Later, /setup only changes the settings.
    if (!before.lastPosted) {
      try {
        await this.post(true);
      } catch (error) {
        console.error(error);
        return "Discord had a problem while I was posting. Run `/setup` again in a minute.";
      }
    }
    return `Done! New problems in <#${channel}> at ${hour}:00 New York time: ${schedule}. Reviews are on Sundays, once there are three posts to look back on. Anyone can request a topic with \`/topic\`.`;
  }

  async request(user, topic) {
    const before = await this.load();
    const { state, reply } = addRequest(before, user, topic);
    await this.ctx.storage.put("state", state);
    return before.channel ? reply : `${reply}\n${NOT_SET_UP}`;
  }

  async queue() {
    const state = await this.load();
    if (!state.channel) return NOT_SET_UP;
    let next = nextAt(this.now(), state.hour);
    if (newYork(next).day === state.lastPosted) next = nextAt(next, state.hour); // set up early in the day
    return describeQueue(state, newYork(next).day, this.postsSinceReview());
  }

  // --- Solving ---

  /** Marks a problem solved, or takes it back. Returns the message's new parts and a private note. */
  solve(day, level, user) {
    const [post] = this.sql.exec("SELECT 1 FROM posts WHERE day = ? AND level = ?", day, level).toArray();
    if (!post) return null;
    const undone = this.sql.exec("DELETE FROM solves WHERE day = ? AND level = ? AND user = ?", day, level, user).rowsWritten > 0;
    if (!undone) this.sql.exec("INSERT INTO solves VALUES (?, ?, ?)", day, level, user);
    const users = this.sql.exec("SELECT user FROM solves WHERE day = ? AND level = ? ORDER BY rowid", day, level).toArray().map((r) => r.user);
    return { parts: solvedParts(day, level, users), note: undone ? "Took your solve back." : this.praise(day, user) };
  }

  praise(day, user) {
    const [{ n }] = this.sql.exec("SELECT count(*) AS n FROM solves WHERE day = ? AND user = ?", day, user).toArray();
    const total = Object.keys(LEVELS).length;
    const days = this.streaks().get(user) ?? 0;
    return (n === total ? "🏆 All three done!" : `Nice! ${n} of ${total} done.`) + (days > 1 ? ` 🔥 ${days} posts in a row.` : "");
  }

  /** Everyone's current streak, by user. */
  streaks() {
    const days = this.sql.exec("SELECT DISTINCT day FROM posts ORDER BY day DESC").toArray().map((r) => r.day);
    const solved = new Map();
    for (const { user, day } of this.sql.exec("SELECT DISTINCT user, day FROM solves")) {
      if (!solved.has(user)) solved.set(user, new Set());
      solved.get(user).add(day);
    }
    const today = newYork(this.now()).day;
    return new Map([...solved].map(([user, theirs]) => [user, streak(days, theirs, today)]));
  }

  /** Every problem posted since the last review, with who solved it. */
  week() {
    const rows = this.sql.exec(`SELECT day, level, slug, topic,
      (SELECT group_concat(user) FROM solves s WHERE s.day = p.day AND s.level = p.level) AS users
      FROM posts p WHERE day > coalesce((SELECT max(day) FROM posts WHERE review), '') ORDER BY day`).toArray();
    return rows.map((r) => ({ ...r, users: r.users ? r.users.split(",") : [] }));
  }

  postsSinceReview() {
    return new Set(this.week().map((r) => r.day)).size;
  }

  // --- Posting ---

  /** Sends today's messages, if there are any and they aren't out. `now` posts on any day. */
  post(now = false) {
    // /setup and the alarm can overlap: both wait for the same post.
    return (this.posting ??= this.sendToday(now).finally(() => (this.posting = null)));
  }

  /** Today's messages, or null on a day without any. */
  plan(state, day, now) {
    const kind = now ? "pattern" : dayKind(state, day, this.postsSinceReview());
    if (kind === "review") {
      const week = this.week();
      const picks = pickReview(week);
      if (picks) return { next: null, messages: reviewMessages(state, day, picks, week, this.streaks()) };
    }
    return kind === "pattern" ? { next: upNext(state), messages: dailyMessages(state, day) } : null;
  }

  async sendToday(now) {
    const day = newYork(this.now()).day;
    const state = await this.load();
    // The plan remembers how far a post got, so a retry goes on from there.
    let plan = await this.ctx.storage.get("plan");
    if (plan?.day !== day) {
      if (state.lastPosted === day) return;
      plan = this.plan(state, day, now);
      if (!plan) return;
      Object.assign(plan, { day, channel: state.channel, sent: 0 });
    }
    while (plan.sent < plan.messages.length) {
      const { payload, thread, problem } = plan.messages[plan.sent];
      if (!plan.message) {
        if (problem) {
          this.sql.exec("INSERT OR REPLACE INTO posts VALUES (?, ?, ?, ?, ?)", day, problem.level, problem.slug, problem.topic, plan.next ? 0 : 1);
        }
        plan.message = (await api(this.env, "POST", `/channels/${plan.channel}/messages`, payload)).id;
        if (plan.sent === 0) {
          // Loaded again: a request can have come in while the message was going out.
          const latest = await this.load();
          await this.ctx.storage.put("state", { ...(plan.next ? advance(latest, plan.next) : latest), lastPosted: day });
        }
        await this.ctx.storage.put("plan", plan);
      }
      if (thread) await this.openThread(plan.channel, plan.message, thread);
      plan.message = null;
      plan.sent++;
      await this.ctx.storage.put("plan", plan);
    }
    await this.ctx.storage.delete("plan");
  }

  async openThread(channel, message, name) {
    try {
      await api(this.env, "POST", `/channels/${channel}/messages/${message}/threads`, { name, auto_archive_duration: WEEK_IN_MINUTES });
    } catch (error) {
      // Not allowed, or this message has one already: the problems still go out.
      if (!(error.status >= 400 && error.status < 500) || error.status === 429) throw error;
      console.error(error);
    }
  }

  async alarm() {
    const now = this.now();
    const { channel, hour } = await this.load();
    if (!channel) return;
    let again = nextAt(now, hour);
    try {
      await this.post();
    } catch (error) {
      console.error(error);
      // Discord trouble: try again soon. Kicked, or the channel is gone: not before tomorrow.
      if (![403, 404].includes(error.status)) again = Math.min(again, now + RETRY);
    }
    await this.ctx.storage.setAlarm(again);
  }
}

const serverOf = (interaction, env) => env.SERVERS.get(env.SERVERS.idFromName(interaction.guild_id));
const message = (content, flags) => ({ type: 4, data: { content, flags, allowed_mentions: { parse: [] } } });

async function runCommand(interaction, env, ctx) {
  const { name, options = [] } = interaction.data;
  const option = (key) => options.find((o) => o.name === key)?.value;
  const server = serverOf(interaction, env);
  if (name === "topic") return message(await server.request(interaction.member.user.id, option("name")));
  if (name === "queue") return message(await server.queue(), EPHEMERAL);
  if (name === "setup") {
    const missing = missingPermissions(interaction.app_permissions);
    if (missing.length) {
      return message(`I need these permissions in this channel: **${missing.join("**, **")}**. Add them, then run \`/setup\` again.`, EPHEMERAL);
    }
    // Posting takes longer than the 3 seconds Discord waits, so the answer follows.
    ctx.waitUntil((async () => {
      const content = await server.setup(interaction.channel_id, option("days") ?? DEFAULT_SCHEDULE, option("hour") ?? 9, option("role") ?? null);
      await api(env, "PATCH", `/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`, { content });
    })());
    return { type: 5, data: { flags: EPHEMERAL } };
  }
  return message("I don't know that command.", EPHEMERAL);
}

async function pressButton(interaction, env, ctx) {
  const [action, day, level] = interaction.data.custom_id.split(":");
  const result = action === "solved" ? await serverOf(interaction, env).solve(day, level, interaction.member.user.id) : null;
  if (!result) return message("That button no longer works.", EPHEMERAL);
  ctx.waitUntil(api(env, "POST", `/webhooks/${interaction.application_id}/${interaction.token}`, { content: result.note, flags: EPHEMERAL })
    .catch((error) => console.error(error)));
  return { type: 7, data: result.parts };
}

async function handleInteraction(request, env, ctx) {
  const body = await request.text();
  if (!(await verify(env, request, body))) return new Response("invalid request signature", { status: 401 });
  const interaction = JSON.parse(body);
  if (interaction.type === 1) return Response.json({ type: 1 }); // Discord checking the URL
  if (!interaction.guild_id) return new Response("unsupported", { status: 400 });
  if (interaction.type === 2) return Response.json(await runCommand(interaction, env, ctx));
  if (interaction.type === 3) return Response.json(await pressButton(interaction, env, ctx));
  return new Response("unsupported", { status: 400 });
}

async function handleInstall(origin, env) {
  if (!env.DISCORD_BOT_TOKEN) return new Response("Add the secret DISCORD_BOT_TOKEN to this Worker first, then reload.", { status: 503 });
  try {
    const invite = await install(env, origin);
    return new Response(
      `<!doctype html><meta charset="utf-8"><title>LeetCode bot</title><body style="font:16px system-ui;margin:3em">
<p>Connected to Discord.</p><p><a href="${invite}">Add the bot to your server</a>, then run <code>/setup</code> in the channel for the posts.</p>`,
      { headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  } catch (error) {
    console.error(error);
    return new Response(error.status === 401 ? "Discord rejected DISCORD_BOT_TOKEN. Reset the token and save the new one." : "Discord didn't accept the setup. Reload to try again; the Worker's logs have the details.", { status: 502 });
  }
}

export default {
  async fetch(request, env, ctx) {
    const { pathname, origin } = new URL(request.url);
    if (request.method === "POST" && pathname === "/discord") return handleInteraction(request, env, ctx);
    if (request.method === "GET" && pathname === "/install") return handleInstall(origin, env);
    return new Response("not found", { status: 404 });
  },
};
