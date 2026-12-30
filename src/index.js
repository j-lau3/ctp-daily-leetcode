// The Discord bot: a LeetCode pattern a week, with a lesson, three problems and a review.
// Discord calls POST /discord for each command and button; each server's Durable Object keeps
// its data and wakes itself up every day to see if there's something to post.
import { DurableObject } from "cloudflare:workers";
import { api, install, missingPermissions, verify } from "./discord.js";
import {
  addDays, addRequest, buttons, catchUp, describeQueue, isDue, MARKS, markFields, messagesFor, mondayFrom, newState,
  newYork, nextAt, nextStep, noteFor, startWeek, STEPS, streak, timeAt, upNext, welcome,
} from "./pattern.js";

const RETRY = 15 * 60_000;
const EPHEMERAL = 64;
const WEEK_IN_MINUTES = 10080; // how long a quiet thread stays in the channel list
const NOT_SET_UP = "Not set up yet: someone with Manage Server needs to run `/setup` in the channel for the posts.";

export class Server extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // `monday` is the week a problem was posted in, `sent` whether its message is out.
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS posts (id INTEGER PRIMARY KEY, monday TEXT, level TEXT, slug TEXT, topic TEXT, review INTEGER, sent INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS marks (post INTEGER, user TEXT, mark TEXT, at INTEGER, PRIMARY KEY (post, user));`);
  }

  now() {
    return Date.now();
  }

  async load() {
    return { ...newState(), ...(await this.ctx.storage.get("state")) };
  }

  // --- Commands ---

  async setup(channel, hour, role) {
    const before = await this.load();
    const state = { ...before, channel, hour, role };
    if (!before.channel) {
      state.monday = mondayFrom(newYork(this.now()).day);
      await this.ctx.storage.put("plan", { monday: state.monday, messages: [welcome(state)], sent: 0 });
    }
    await this.ctx.storage.put("state", state);
    await this.ctx.storage.setAlarm(nextAt(this.now(), hour));
    try {
      await this.post();
    } catch (error) {
      console.error(error);
      return "Discord had a problem while I was posting. Run `/setup` again in a minute.";
    }
    const { monday, step } = await this.load();
    const next = timeAt(addDays(monday, STEPS[step].offset), hour) / 1000;
    return `Done! I'll post in <#${channel}> on Mondays, Tuesdays, Thursdays and Sundays at ${hour}:00 New York time. Next up: <t:${next}:F>. Anyone can request a topic with \`/topic\`.`;
  }

  async request(user, topic) {
    const before = await this.load();
    const { state, reply } = addRequest(before, user, topic);
    await this.ctx.storage.put("state", state);
    return before.channel ? reply : `${reply}\n${NOT_SET_UP}`;
  }

  async queue() {
    const state = await this.load();
    return state.channel ? describeQueue(catchUp(state, newYork(this.now()).day)) : NOT_SET_UP;
  }

  // --- Marks ---

  /** Saves how someone did on a problem; the same button again takes it back. Returns the
   *  problem's marks and a private note, or null if the problem doesn't exist. */
  mark(id, user, mark) {
    if (!MARKS[mark] || !this.sql.exec("SELECT 1 FROM posts WHERE id = ?", id).toArray().length) return null;
    const [old] = this.sql.exec("SELECT mark FROM marks WHERE post = ? AND user = ?", id, user).toArray();
    this.sql.exec("DELETE FROM marks WHERE post = ? AND user = ?", id, user);
    if (old?.mark === mark) return { marks: this.marksOf(id), note: noteFor(null) };
    this.sql.exec("INSERT INTO marks VALUES (?, ?, ?, ?)", id, user, mark, this.now());
    return { marks: this.marksOf(id), note: noteFor(mark, this.streaks().get(user)) };
  }

  marksOf(id) {
    const marks = Object.fromEntries(Object.keys(MARKS).map((mark) => [mark, []]));
    for (const { user, mark } of this.sql.exec("SELECT user, mark FROM marks WHERE post = ? ORDER BY at", id)) marks[mark].push(user);
    return marks;
  }

  /** Everyone's current streak, by user. */
  streaks() {
    const posts = this.sql.exec("SELECT id FROM posts WHERE sent ORDER BY id DESC").toArray().map((r) => r.id);
    const marked = new Map();
    for (const { user, post } of this.sql.exec("SELECT user, post FROM marks")) {
      if (!marked.has(user)) marked.set(user, new Set());
      marked.get(user).add(post);
    }
    return new Map([...marked].map(([user, theirs]) => [user, streak(posts, theirs)]));
  }

  /** Every problem posted, oldest first, with its marks. */
  history() {
    return this.sql.exec("SELECT id, monday, level, slug, topic, review FROM posts WHERE sent ORDER BY id").toArray()
      .map((r) => ({ ...r, marks: this.marksOf(r.id) }));
  }

  // --- Posting ---

  /** Sends whatever is due. */
  post() {
    // /setup and the alarm can overlap: both wait for the same posts.
    return (this.posting ??= this.sendDue().finally(() => (this.posting = null)));
  }

  async sendDue() {
    // A plan is a post that's on its way. It remembers how far it got, so a retry goes on from there.
    let plan = await this.ctx.storage.get("plan");
    while ((plan ??= await this.planNext())) {
      while (plan.sent < plan.messages.length) await this.sendNext(plan);
      await this.ctx.storage.delete("plan");
      plan = null;
    }
  }

  /** Works out the next post if it's due, and saves it together with the state that follows. */
  async planNext() {
    const now = newYork(this.now());
    let state = await this.load();
    if (!state.channel) return null;
    state = catchUp(state, now.day);
    if (!isDue(state, now)) return null;
    const { request } = upNext(state);
    if (state.step === 0) state = startWeek(state);
    const history = this.history();
    const week = history.filter((r) => r.monday === state.monday && !r.review);
    const messages = messagesFor(state, { request, week, history, streaks: this.streaks() });
    for (const { problem: p, payload } of messages) {
      if (!p) continue;
      const { id } = this.sql.exec("INSERT INTO posts (monday, level, slug, topic, review) VALUES (?, ?, ?, ?, ?) RETURNING id",
        state.monday, p.level, p.slug, p.topic, p.review ? 1 : 0).one();
      p.id = id;
      payload.components = buttons(id);
    }
    const plan = { monday: state.monday, messages, sent: 0 };
    await this.ctx.storage.put({ state: nextStep(state), plan });
    return plan;
  }

  async sendNext(plan) {
    const { payload, thread, problem } = plan.messages[plan.sent];
    if (!plan.message) {
      const { channel } = await this.load();
      const { id } = await api(this.env, "POST", `/channels/${channel}/messages`, payload);
      plan.message = { channel, id };
      if (problem) this.sql.exec("UPDATE posts SET sent = 1 WHERE id = ?", problem.id);
      await this.ctx.storage.put("plan", plan);
    }
    if (thread) await this.openThread(plan.message, thread);
    plan.message = null;
    plan.sent++;
    await this.ctx.storage.put("plan", plan);
  }

  async openThread({ channel, id }, name) {
    try {
      await api(this.env, "POST", `/channels/${channel}/messages/${id}/threads`, { name, auto_archive_duration: WEEK_IN_MINUTES });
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
      // A post that couldn't go out for a week is no use any more.
      const plan = await this.ctx.storage.get("plan");
      if (plan && newYork(now).day >= addDays(plan.monday, 7)) await this.ctx.storage.delete("plan");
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
      const content = await server.setup(interaction.channel_id, option("hour") ?? 9, option("role") ?? null);
      await api(env, "PATCH", `/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`, { content });
    })());
    return { type: 5, data: { flags: EPHEMERAL } };
  }
  return message("I don't know that command.", EPHEMERAL);
}

async function pressButton(interaction, env, ctx) {
  const [action, id, mark] = interaction.data.custom_id.split(":");
  const result = action === "mark" ? await serverOf(interaction, env).mark(Number(id), interaction.member.user.id, mark) : null;
  if (!result) return message("That button no longer works.", EPHEMERAL);
  ctx.waitUntil(api(env, "POST", `/webhooks/${interaction.application_id}/${interaction.token}`, { content: result.note, flags: EPHEMERAL })
    .catch((error) => console.error(error)));
  const [embed] = interaction.message.embeds;
  return { type: 7, data: {
    embeds: [{ ...embed, fields: markFields(result.marks) }], components: buttons(id, result.marks), allowed_mentions: { parse: [] },
  } };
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
