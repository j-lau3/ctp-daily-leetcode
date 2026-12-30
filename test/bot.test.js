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
import { newYork, nextAt } from "../src/pattern.js";

const keys = generateKeyPairSync("ed25519");
const verify_key = keys.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
const calls = [];
let messageStatus = 200;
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

async function command(name, options = {}, user = "1") {
  const response = await interact({
    type: 2, guild_id: "guild", channel_id: "chan", member: { user: { id: user } },
    data: { name, options: Object.entries(options).map(([name, value]) => ({ name, value })) },
  });
  assert.equal(response.status, 200);
  return (await response.json()).data;
}

const messages = () => calls.filter((c) => c.path === "/channels/chan/messages").map((c) => c.body.content.split("\n")[0]);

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
    if (req.url.endsWith("/messages")) status = messageStatus;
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

test("setup, requests and the daily post", async () => {
  assert.match((await command("queue")).content, /Not set up yet/);

  messageStatus = 403;
  assert.match((await command("setup")).content, /can't post in this channel/);
  messageStatus = 200;
  calls.length = 0;
  assert.match((await command("setup", { hour: 8 })).content, /Three problems a day in <#chan>, at 8:00/);
  assert.deepEqual(messages(), ["## Pattern of the Day: Arrays & Hashing"]);
  assert.match((await command("setup", { hour: 8 })).content, /already went out/); // no second post
  assert.equal(messages().length, 1);
  const alarm = async () => (await fetch(`${url}/test/alarm`)).json();
  assert.equal(await alarm(), nextAt(Date.now(), 8));

  assert.match((await command("topic", { name: "Graphs" }, "5")).content, /Added \*\*Graphs\*\*/);
  const queue = (await command("queue")).content;
  assert.match(queue, /1\. \*\*Graphs\*\* \(requested by <@5>\)\n2\. Two Pointers/);

  // Discord is down when the alarm goes off: it's tried again within 15 minutes.
  messageStatus = 500;
  calls.length = 0;
  await fetch(`${url}/test/due`);
  await until(async () => messages().length && (await alarm()), "the failed post");
  assert.ok((await alarm()) <= Date.now() + 15 * 60_000);

  messageStatus = 200;
  calls.length = 0;
  await fetch(`${url}/test/due`);
  await until(async () => messages().length && (await alarm()), "the daily post");
  assert.deepEqual(messages(), ["## Pattern of the Day: Graphs"]);
  assert.equal(newYork(await alarm()).hour, 8);
  assert.match((await command("queue")).content, /1\. Two Pointers/);
});
