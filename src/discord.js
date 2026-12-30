import { DEFAULT_SCHEDULE, NAMES, SCHEDULES } from "./pattern.js";

const MANAGE_SERVER = "32";
const NEEDED = { "View Channel": 10, "Send Messages": 11, "Embed Links": 14, "Create Public Threads": 35 }; // bit numbers
const PERMISSIONS = Object.values(NEEDED).reduce((sum, bit) => sum + 2 ** bit, 0);

/** The permissions the bot lacks in a channel, given what Discord says it has there. */
export const missingPermissions = (has) => Object.keys(NEEDED).filter((name) => !((BigInt(has) >> BigInt(NEEDED[name])) & 1n));
const [STRING, INTEGER, ROLE] = [3, 4, 8];

const inServers = { type: 1, contexts: [0], integration_types: [0] };
export const COMMANDS = [
  {
    ...inServers, name: "topic", description: "Request the topic of an upcoming post",
    options: [{
      type: STRING, name: "name", description: "The topic", required: true,
      choices: NAMES.map((name) => ({ name, value: name })),
    }],
  },
  { ...inServers, name: "queue", description: "See which topics are coming up" },
  {
    ...inServers, name: "setup", description: "Post the problems in this channel",
    default_member_permissions: MANAGE_SERVER,
    options: [
      {
        type: STRING, name: "days", description: `Days with a new pattern (default ${DEFAULT_SCHEDULE})`,
        choices: Object.keys(SCHEDULES).map((name) => ({ name, value: name })),
      },
      { type: INTEGER, name: "hour", description: "Hour to post, 0-23, New York time (default 9)", min_value: 0, max_value: 23 },
      { type: ROLE, name: "role", description: "Role to ping (default none)" },
    ],
  },
];

export async function api(env, method, path, body, tries = 3) {
  const response = await fetch((env.DISCORD_API ?? "https://discord.com/api/v10") + path, {
    method,
    headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  if (response.status === 429 && tries > 1) {
    const { retry_after = 1 } = await response.json().catch(() => ({}));
    if (retry_after <= 10) {
      await new Promise((resolve) => setTimeout(resolve, retry_after * 1000 + 100));
      return api(env, method, path, body, tries - 1);
    }
  }
  if (!response.ok) {
    const error = new Error(`Discord ${response.status} on ${method} ${path}: ${(await response.text()).slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

let application; // the token's own app: id and public key. Fetched once per Worker instance.
export async function getApplication(env) {
  return (application ??= await api(env, "GET", "/applications/@me"));
}

const fromHex = (hex) => Uint8Array.from(hex.match(/../g) ?? [], (byte) => parseInt(byte, 16));

/** Whether Discord really sent this request. */
export async function verify(env, request, body) {
  const signature = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");
  if (!/^[0-9a-f]{128}$/i.test(signature ?? "") || !timestamp) return false;
  const { verify_key } = await getApplication(env);
  const key = await crypto.subtle.importKey("raw", fromHex(verify_key), "Ed25519", false, ["verify"]);
  return crypto.subtle.verify("Ed25519", key, fromHex(signature), new TextEncoder().encode(timestamp + body));
}

/** Registers the commands and tells Discord where to send them. Safe to repeat. */
export async function install(env, origin) {
  const { id } = await getApplication(env);
  await api(env, "PUT", `/applications/${id}/commands`, COMMANDS);
  // Discord calls this URL, once validly signed and once not, before accepting it.
  await api(env, "PATCH", "/applications/@me", { interactions_endpoint_url: `${origin}/discord` });
  return `https://discord.com/oauth2/authorize?client_id=${id}&scope=bot+applications.commands&permissions=${PERMISSIONS}`;
}
