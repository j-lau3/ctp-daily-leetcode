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

async function send(type, data, user, app_permissions = ALL) {
  const response = await interact({
    type, guild_id: "guild", channel_id: "chan", application_id: "app", token: "tok", app_permissions,
    member: { user: { id: user } }, data,
  });
  assert.equal(response.status, 200);
  return response.json();
}

const command = (name, options = {}, user = "1", permissions) =>
  send(2, { name, options: Object.entries(options).map(([name, value]) => ({ name, value })) }, user, permissions);

/** Runs /setup and waits for the answer that follows the post. */
async function setup(options) {
  const answered = () => calls.filter((c) => c.path === "/webhooks/app/tok/messages/@original");
  const already = answered().length;
  assert.equal((await command("setup", options)).type, 5);
  await until(() => answered().length > already, "the answer to /setup");
  return answered().at(-1).body.content;
}

/** Presses Solved on a problem and returns the message's new parts and the private note. */
async function press(id, user) {
  const notes = () => calls.filter((c) => c.path === "/webhooks/app/tok");
  const already = notes().length;
  const { type, data } = await send(3, { custom_id: id }, user);
  assert.equal(type, 7);
  await until(() => notes().length > already, "the note after pressing Solved");
  return { ...data, note: notes().at(-1).body.content };
}

const posts = () => calls.filter((c) => c.path === "/channels/chan/messages").map((c) => c.body);
const headers = () => posts().filter((m) => !m.embeds).map((m) => m.content);
const buttons = () => posts().filter((m) => m.embeds).map((m) => m.components[0].components[0].custom_id);
const threads = () => calls.filter((c) => c.path.endsWith("/threads"));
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

test("a first setup posts right away, one message and thread per problem", async () => {
  await at("2027-01-05T20:00:00Z"); // a Tuesday, so not one of the usual days
  assert.match((await command("queue")).data.content, /Not set up yet/);
  const refused = await command("setup", {}, "1", String(2n ** 10n + 2n ** 11n));
  assert.match(refused.data.content, /\*\*Embed Links\*\*, \*\*Create Public Threads\*\*/);
  assert.equal(posts().length, 0);

  assert.match(await setup({ hour: 8 }), /<#chan> at 8:00 New York time: Monday, Wednesday and Friday/);
  assert.match(headers()[0], /^## Pattern of the Day: Array \/ String\n/);
  assert.deepEqual(buttons(), ["solved:2027-01-05:Easy", "solved:2027-01-05:Medium", "solved:2027-01-05:Hard"]);
  assert.match(posts()[1].embeds[0].description, /^Hint: \|\|.+\|\|$/);
  assert.deepEqual(threads().map((c) => c.body.name.slice(0, 2)), ["🟢", "🟡", "🔴"]);
  assert.equal(await hook("alarm"), Date.parse("2027-01-06T13:00:00Z"));

  await setup({ hour: 9 }); // changing a setting doesn't post again
  assert.equal(headers().length, 1);
});

test("the Solved button counts, undoes and keeps streaks", async () => {
  const first = await press("solved:2027-01-05:Easy", "7");
  assert.equal(first.content, "✅ Solved by <@7>");
  assert.equal(first.components[0].components[0].label, "Solved (1)");
  assert.equal(first.note, "Nice! 1 of 3 done.");
  assert.equal((await press("solved:2027-01-05:Easy", "8")).content, "✅ Solved by <@7>, <@8>");
  const undone = await press("solved:2027-01-05:Easy", "8");
  assert.equal(undone.content, "✅ Solved by <@7>");
  assert.equal(undone.note, "Took your solve back.");
  await press("solved:2027-01-05:Medium", "7");
  assert.equal((await press("solved:2027-01-05:Hard", "7")).note, "🏆 All three done!");
  assert.equal((await send(3, { custom_id: "solved:1999-01-01:Easy" }, "7")).type, 4);
});

test("a request goes out on the next posting day, and a failed post picks up where it stopped", async () => {
  assert.match((await command("topic", { name: "Graphs" }, "5")).data.content, /Added \*\*Graphs\*\*/);
  assert.match((await command("queue")).data.content, /\nWed, Jan 6: \*\*Graphs\*\* \(requested by <@5>\)\nFri, Jan 8: Hash Map/);

  calls.length = 0;
  await at("2027-01-06T14:00:00Z");
  failNext = (call) => call.body?.embeds?.[0].title.includes("Medium") && 500;
  assert.equal(await hook("ring"), Date.parse("2027-01-06T14:15:00Z"));
  await at("2027-01-06T14:15:00Z");
  assert.equal(await hook("ring"), Date.parse("2027-01-07T14:00:00Z"));
  assert.match(headers().join(), /^## Pattern of the Day: Graphs\nRequested by <@5>/);
  assert.equal(headers().length, 1);
  assert.equal(buttons().filter((id) => id.endsWith("Easy")).length, 1);
  assert.equal(threads().length, 3);
  assert.match((await press("solved:2027-01-06:Easy", "7")).note, /🔥 2 posts in a row/);
});

test("a refused thread doesn't stop the problems", async () => {
  await at("2027-01-07T14:00:00Z");
  calls.length = 0;
  await hook("ring"); // Thursday: nothing
  assert.equal(posts().length, 0);
  await at("2027-01-08T14:00:00Z");
  failNext = (call) => call.path.endsWith("/threads") && 403;
  await hook("ring");
  assert.equal(buttons().length, 3);
  assert.equal(threads().length, 3);
  assert.match((await press("solved:2027-01-08:Hard", "7")).note, /🔥 3 posts in a row/);
});

test("Sunday reviews the week with the pattern hidden", async () => {
  await command("topic", { name: "Tries" }, "5");
  assert.match((await command("queue")).data.content, /\nSun, Jan 10: Review day\nMon, Jan 11: \*\*Tries\*\*/);
  calls.length = 0;
  await at("2027-01-10T14:00:00Z");
  await hook("ring");
  const [top] = headers();
  assert.match(top, /## Weekly Recap\n\*\*Patterns:\*\* Array \/ String, Graphs, Hash Map \/ Set\n\*\*Solved:\*\* 5 by 1 person/);
  assert.match(top, /\*\*Top streaks:\*\* <@7> 🔥 3\n\*\*Did all three:\*\* 🏆 <@7>\n/);
  const cards = posts().slice(1).map((m) => m.embeds[0].description);
  const patterns = cards.map((d) => d.match(/^Which pattern is it\? \|\|(.+)\|\|\nHint: /)[1]);
  assert.equal(new Set(patterns).size, 3);

  await at("2027-01-11T14:00:00Z"); // the request waited for Monday
  await hook("ring");
  assert.match(headers()[1], /Pattern of the Day: Tries/);
  await at("2027-01-17T14:00:00Z"); // only one post since the last review
  calls.length = 0;
  await hook("ring");
  assert.equal(posts().length, 0);
});
