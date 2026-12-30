// The Discord bot: three LeetCode problems a day from one category, with a request queue.
// Discord calls POST /discord for each slash command; each server's Durable Object keeps
// its settings and queue, and wakes itself up for the daily post.
import { DurableObject } from "cloudflare:workers";
import { api, install, verify } from "./discord.js";
import { addRequest, advance, describeQueue, newState, newYork, nextAt, toMessage, upNext } from "./pattern.js";

const RETRY = 15 * 60_000;
const EPHEMERAL = 64;
const NOT_SET_UP = "Not set up yet: someone with Manage Server needs to run `/setup` in the channel for the daily posts.";

export class Server extends DurableObject {
  async load() {
    return { ...newState(), ...(await this.ctx.storage.get("state")) };
  }

  async setup(channel, hour, role) {
    const now = Date.now();
    await this.ctx.storage.put("state", { ...(await this.load()), channel, hour, role });
    await this.ctx.storage.setAlarm(nextAt(now, hour));
    let first = "Today's problems already went out.";
    if ((await this.load()).lastPosted !== newYork(now).day) {
      try {
        await this.post();
        first = "Today's problems are above or on their way.";
      } catch (error) {
        console.error(error);
        return "I can't post in this channel. Give me **View Channel**, **Send Messages** and **Embed Links** here, then run `/setup` again.";
      }
    }
    return `Done! Three problems a day in <#${channel}>, at ${hour}:00 New York time. ${first} Anyone can request a topic with \`/topic\`.`;
  }

  async request(user, topic) {
    const before = await this.load();
    const { state, reply } = addRequest(before, user, topic);
    await this.ctx.storage.put("state", state);
    return before.channel ? reply : `${reply}\n${NOT_SET_UP}`;
  }

  async queue() {
    const state = await this.load();
    return describeQueue(state) + (state.channel ? "" : `\n${NOT_SET_UP}`);
  }

  async post() {
    const state = await this.load();
    const next = upNext(state);
    const day = newYork(Date.now()).day;
    await api(this.env, "POST", `/channels/${state.channel}/messages`, toMessage(state));
    // Loaded again: a request can have come in while the message was going out.
    await this.ctx.storage.put("state", advance(await this.load(), next, day));
  }

  async alarm() {
    const now = Date.now();
    const { channel, hour, lastPosted } = await this.load();
    if (!channel) return;
    let again = nextAt(now, hour);
    try {
      if (lastPosted !== newYork(now).day) await this.post();
    } catch (error) {
      console.error(error);
      // Discord trouble: try again soon. Kicked, or the channel is gone: not before tomorrow.
      if (![403, 404].includes(error.status)) again = Math.min(again, now + RETRY);
    }
    await this.ctx.storage.setAlarm(again);
  }
}

async function run(interaction, env) {
  const { name, options = [] } = interaction.data;
  const option = (key) => options.find((o) => o.name === key)?.value;
  const server = env.SERVERS.get(env.SERVERS.idFromName(interaction.guild_id));
  if (name === "topic") return { content: await server.request(interaction.member.user.id, option("name")) };
  if (name === "queue") return { content: await server.queue(), flags: EPHEMERAL };
  if (name === "setup") {
    return { content: await server.setup(interaction.channel_id, option("hour") ?? 9, option("role") ?? null), flags: EPHEMERAL };
  }
  return { content: "I don't know that command.", flags: EPHEMERAL };
}

async function handleInteraction(request, env) {
  const body = await request.text();
  if (!(await verify(env, request, body))) return new Response("invalid request signature", { status: 401 });
  const interaction = JSON.parse(body);
  if (interaction.type === 1) return Response.json({ type: 1 }); // Discord checking the URL
  if (interaction.type !== 2 || !interaction.guild_id) return new Response("unsupported", { status: 400 });
  const data = await run(interaction, env);
  return Response.json({ type: 4, data: { ...data, allowed_mentions: { parse: [] } } });
}

async function handleInstall(origin, env) {
  if (!env.DISCORD_BOT_TOKEN) return new Response("Add the secret DISCORD_BOT_TOKEN to this Worker first, then reload.", { status: 503 });
  try {
    const invite = await install(env, origin);
    return new Response(
      `<!doctype html><meta charset="utf-8"><title>LeetCode bot</title><body style="font:16px system-ui;margin:3em">
<p>Connected to Discord.</p><p><a href="${invite}">Add the bot to your server</a>, then run <code>/setup</code> in the channel for the daily posts.</p>`,
      { headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  } catch (error) {
    console.error(error);
    return new Response(error.status === 401 ? "Discord rejected DISCORD_BOT_TOKEN. Reset the token and save the new one." : "Discord didn't accept the setup. Reload to try again; the Worker's logs have the details.", { status: 502 });
  }
}

export default {
  async fetch(request, env) {
    const { pathname, origin } = new URL(request.url);
    if (request.method === "POST" && pathname === "/discord") return handleInteraction(request, env);
    if (request.method === "GET" && pathname === "/install") return handleInstall(origin, env);
    return new Response("not found", { status: 404 });
  },
};
