// Runs the Worker in Cloudflare's local runtime against a stand-in for Discord.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

const keys = generateKeyPairSync("ed25519");
const verify_key = keys.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
const calls = [];
let failNext = null; // (call) => status, for calls Discord should refuse
let ids = 0;
let bot, discord, dir, url;

const freePort = () => new Promise((resolve) => {
  const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

async function interact(interaction, { tamper = false } = {}) {
  const body = JSON.stringify(interaction);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = sign(null, Buffer.from(timestamp + body), keys.privateKey).toString("hex");
  return fetch(`${url}/discord`, {
    method: "POST",
    headers: { "X-Signature-Ed25519": signature, "X-Signature-Timestamp": timestamp },
    body: tamper ? body + " " : body,
  });
}

const ALL = String(2n ** 10n + 2n ** 11n + 2n ** 14n + 2n ** 35n);

async function send(type, data, user, { app_permissions = ALL, ...rest } = {}) {
  const response = await interact({
    type, guild_id: "guild", channel_id: "chan", application_id: "app", token: "tok", app_permissions,
    member: { user: { id: user } }, data, ...rest,
  });
  assert.equal(response.status, 200);
  return response.json();
}

const command = (name, options = {}, user = "1", permissions) =>
  send(2, { name, options: Object.entries(options).map(([name, value]) => ({ name, value })) }, user, permissions && { app_permissions: permissions });

/** Runs /setup and waits for the answer that follows the post. */
async function setup(options) {
  const answered = () => calls.filter((c) => c.path === "/webhooks/app/tok/messages/@original");
  const already = answered().length;
  assert.equal((await command("setup", options)).type, 5);
  await until(() => answered().length > already, "the answer to /setup");
  return answered().at(-1).body.content;
}

/** Presses a button on a problem and returns its new fields and labels, and the private note. */
async function press(problem, mark, user) {
  const notes = () => calls.filter((c) => c.path === "/webhooks/app/tok");
  const already = notes().length;
  const custom_id = problem.components[0].components.map((c) => c.custom_id).find((id) => id.endsWith(`:${mark}`));
  const { type, data } = await send(3, { custom_id }, user, { message: { embeds: problem.embeds } });
  assert.equal(type, 7);
  assert.equal(data.embeds[0].title, problem.embeds[0].title);
  assert.deepEqual(data.embeds[0].footer, problem.embeds[0].footer);
  await until(() => notes().length > already, "the note after pressing a button");
  return {
    fields: data.embeds[0].fields.map((f) => `${f.name}: ${f.value}`),
    labels: data.components[0].components.map((c) => c.label), note: notes().at(-1).body.content,
  };
}

const posts = () => calls.filter((c) => c.path === "/channels/chan/messages").map((c) => c.body);
const problems = () => posts().filter((m) => m.components);
const threads = () => calls.filter((c) => c.path.endsWith("/threads")).map((c) => c.body.name);
/** Moves the clock, lets the alarm go off and returns when it wants to be woken next. */
async function ringAt(iso) {
  calls.length = 0;
  await at(iso);
  return new Date(await hook("ring")).toISOString();
}
const hook = async (path) => (await fetch(`${url}/test/${path}`)).json();
const at = (iso) => hook(`time?ms=${Date.parse(iso)}`);

async function until(check, what) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await sleep(100);
  }
  assert.fail(`timed out: ${what}`);
}

before(async () => {
  discord = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    calls.push({ method: req.method, path: req.url, auth: req.headers.authorization, body });
    let [status, reply] = [200, {}];
    if (req.url === "/applications/@me") reply = { id: "app", verify_key };
    if (req.method === "PATCH") {
      // What Discord does before accepting an endpoint: a signed ping, and a badly signed one.
      const good = await interact({ type: 1 });
      const bad = await interact({ type: 1 }, { tamper: true });
      if (good.status !== 200 || (await good.json()).type !== 1 || bad.status !== 401) status = 400;
    }
    if (req.url.endsWith("/messages")) reply = { id: `m${++ids}` };
    const refused = failNext?.(calls.at(-1));
    if (refused) [status, failNext] = [refused, null];
    res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(reply));
  });
  await new Promise((resolve) => discord.listen(0, "127.0.0.1", resolve));
  const port = await freePort();
  url = `http://127.0.0.1:${port}`;
  dir = mkdtempSync(join(tmpdir(), "bot-"));
  bot = spawn(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "dev", "test/worker.js", "--port", port,
    "--ip", "127.0.0.1", "--inspector-port", await freePort(), "--persist-to", dir, "--show-interactive-dev-session=false",
    "--var", "DISCORD_BOT_TOKEN:token", "--var", `DISCORD_API:http://127.0.0.1:${discord.address().port}`],
  { env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  bot.stdout.on("data", (d) => (log += d));
  bot.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 300; i++) {
    if (await fetch(url).then(() => true, () => false)) return;
    await sleep(100);
  }
  throw new Error(`the Worker didn't start:\n${log}`);
});

after(async () => {
  discord?.close();
  if (bot) {
    const gone = new Promise((resolve) => bot.once("exit", resolve));
    bot.kill();
    await gone;
  }
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("install registers the commands and an endpoint Discord accepts", async () => {
  const response = await fetch(`${url}/install`);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /client_id=app&scope=bot\+applications\.commands/);
  const put = calls.find((c) => c.method === "PUT");
  assert.equal(put.auth, "Bot token");
  assert.deepEqual(put.body.map((c) => c.name), ["topic", "queue", "setup"]);
  assert.equal(calls.find((c) => c.method === "PATCH").body.interactions_endpoint_url, `${url}/discord`);
});

test("unsigned and tampered requests are refused", async () => {
  assert.equal((await fetch(`${url}/discord`, { method: "POST", body: "{}" })).status, 401);
  assert.equal((await interact({ type: 1 }, { tamper: true })).status, 401);
});

test("setup introduces the bot and waits for Monday", async () => {
  await at("2026-12-30T20:00:00Z"); // a Wednesday
  assert.match((await command("queue")).data.content, /Not set up yet/);
  const refused = await command("setup", {}, "1", String(2n ** 10n + 2n ** 11n));
  assert.match(refused.data.content, /\*\*Embed Links\*\*, \*\*Create Public Threads\*\*/);
  assert.equal(posts().length, 0);

  const first = Date.parse("2027-01-04T14:00:00Z") / 1000;
  assert.match(await setup({}), new RegExp(`<#chan>.*at 9:00.*Next up: <t:${first}:F>`));
  assert.equal(posts().length, 1);
  assert.match(posts()[0].content, new RegExp(`^## Learn LeetCode patterns[^]*first week starts <t:${first}:F>`));
  assert.equal(await hook("alarm"), Date.parse("2026-12-31T14:00:00Z"));
  await setup({ role: "7" }); // changing a setting doesn't post again
  assert.equal(posts().length, 1);
  assert.equal(await ringAt("2026-12-31T14:00:00Z"), "2027-01-01T14:00:00.000Z");
  assert.equal(posts().length, 0);
});

let easy;
test("Monday: a requested topic's lesson and easy problem, resumed after a failure", async () => {
  assert.match((await command("topic", { name: "Graphs" }, "5")).data.content, /Added \*\*Graphs\*\* to the queue, up next week/);
  assert.match((await command("queue")).data.content, /\nJan 4: \*\*Graphs\*\* \(requested by <@5>\)\nJan 11: Array \/ String/);
  failNext = (call) => call.body?.components && 500;
  assert.equal(await ringAt("2027-01-04T14:00:00Z"), "2027-01-04T14:15:00.000Z");
  assert.match(posts()[0].content, /^## This Week: Graphs\nRequested by <@5>\n-# .+\n<@&7>$/);
  assert.match(posts()[0].embeds[0].description, /```py\nfrom collections import deque/);
  assert.match(threads()[0], /^📖 Graphs/);
  assert.equal(await ringAt("2027-01-04T14:15:00Z"), "2027-01-05T14:00:00.000Z");
  assert.equal(posts().length, 1); // only the problem, not the lesson again
  [easy] = problems();
  assert.match(easy.embeds[0].title, /^🟢 Easy/);
  assert.deepEqual(easy.components[0].components.map((c) => c.label), ["Solved", "Solved with help", "Stuck"]);
  assert.match((await command("queue")).data.content, /This week: \*\*Graphs\*\*\nJan 11: Array/);
});

test("the buttons switch, undo and keep streaks", async () => {
  const stuck = await press(easy, "stuck", "8");
  assert.deepEqual(stuck.fields, ["Stuck: 1: Solved it? Leave a tip in the thread."]);
  assert.match(stuck.note, /Thanks for trying/);
  assert.deepEqual((await press(easy, "solved", "7")).labels, ["Solved (1)", "Solved with help", "Stuck (1)"]);
  const switched = await press(easy, "help", "8");
  assert.deepEqual(switched.labels, ["Solved (1)", "Solved with help (1)", "Stuck"]);
  assert.deepEqual(switched.fields, ["Solved by 2: <@7>, <@8>"]);
  assert.equal((await press(easy, "help", "8")).note, "Took that back.");
  await press(easy, "stuck", "8");
  assert.equal((await send(3, { custom_id: "mark:999:solved" }, "7", { message: { embeds: [{}] } })).type, 4);
});

test("Tuesday and Thursday: one problem each, even without its thread", async () => {
  await ringAt("2027-01-05T14:00:00Z");
  assert.match(posts()[0].content, /^\*\*Graphs:\*\* This builds on Monday's problem/);
  assert.match(problems()[0].embeds[0].title, /Medium/);
  assert.match((await press(problems()[0], "help", "7")).note, /🔥 2 in a row/);
  await ringAt("2027-01-06T14:00:00Z");
  assert.equal(posts().length, 0);
  failNext = (call) => call.path.endsWith("/threads") && 403;
  assert.equal(await ringAt("2027-01-07T14:00:00Z"), "2027-01-08T14:00:00.000Z");
  assert.match(problems()[0].embeds[0].title, /Hard/);
  assert.match((await press(problems()[0], "solved", "7")).note, /🔥 3 in a row/);
});

test("Sunday: a recap, and from the second week a problem to guess the pattern of", async () => {
  await ringAt("2027-01-10T14:00:00Z");
  assert.equal(posts().length, 1); // nothing from an earlier week yet
  assert.match(posts()[0].content, /^## Week in Review: Graphs\n\*\*Solved:\*\* 🟢 1  🟡 1  🔴 1\n\*\*Did all three:\*\* 🏆 <@7>\n[^]*What to remember[^]*How they connect:\*\* \|\|/);

  await ringAt("2027-01-11T14:00:00Z");
  assert.match(posts()[0].content, /This Week: Array \/ String/);
  // Down from Monday evening to Friday: both missed problems still come.
  await ringAt("2027-01-15T14:00:00Z");
  assert.deepEqual(problems().map((m) => m.embeds[0].title.split(":")[0]), ["🟡 Medium", "🔴 Hard"]);

  await ringAt("2027-01-17T14:00:00Z");
  const [review] = problems();
  assert.match(review.content, /Guess the pattern/);
  assert.equal(review.embeds[0].title, easy.embeds[0].title); // where someone got stuck
  assert.match(review.embeds[0].description, /^Which pattern is it\? \|\|Graphs\|\|\nHint: /);
  assert.match(threads()[0], /\(review\)$/);
});
