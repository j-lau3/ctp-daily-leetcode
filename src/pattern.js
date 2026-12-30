// What to post and when: no Discord or Cloudflare in here, only the rules.
import patterns from "../problems.json" with { type: "json" };

export const PATTERNS = patterns;
export const NAMES = patterns.map((p) => p.name);
export const LEVELS = { Easy: ["🟢", 0x00b8a3], Medium: ["🟡", 0xffc01e], Hard: ["🔴", 0xff375f] };
export const CHEERS = [
  "Try all three! Warm up on the easy, carry the idea into the medium, then take a swing at the hard.",
  "Go for all three! It's the same idea each time, just better disguised.",
  "Give all three a shot! Getting stuck on the hard one still teaches you the pattern.",
  "See if you can do all three! After each one, ask what it had in common with the last.",
  "All three today? Even 20 honest minutes on the hard one counts.",
];
const ZONE = "America/New_York";

/** A server's state. `next` is the rotation's next category, `turns` how often each has come
 *  up (so it always moves on to new problems), `queue` the requests: [{ user, topic }]. */
export const newState = () => ({ channel: null, hour: 9, role: null, lastPosted: "", next: NAMES[0], turns: {}, queue: [] });

/** What goes out next: the oldest request, or else the rotation's next category. */
export function upNext(state) {
  // A category can be renamed or removed while something still points to it.
  const request = state.queue.find((r) => NAMES.includes(r.topic)) ?? null;
  return { request, topic: request?.topic ?? (NAMES.includes(state.next) ? state.next : NAMES[0]) };
}

export function problemsFor(state, topic) {
  const pattern = PATTERNS[NAMES.indexOf(topic)];
  const turn = state.turns[topic] ?? 0;
  return Object.keys(LEVELS).map((level) => ({ level, ...pattern[level][turn % pattern[level].length] }));
}

/** The state after posting. Requests don't cost the rotation its place. */
export function advance(state, { request, topic }, day) {
  const isRequest = (r) => request && r.user === request.user && r.topic === request.topic;
  return {
    ...state,
    lastPosted: day,
    next: request ? state.next : NAMES[(NAMES.indexOf(topic) + 1) % NAMES.length],
    turns: { ...state.turns, [topic]: (state.turns[topic] ?? 0) + 1 },
    queue: state.queue.filter((r) => !isRequest(r) && NAMES.includes(r.topic)),
  };
}

/** Queues a topic. One waiting request each, so nobody can fill the queue: asking again
 *  changes yours, keeping its place. Returns the new state and what to tell the member. */
export function addRequest(state, user, topic) {
  const taken = state.queue.findIndex((r) => r.topic === topic);
  if (taken >= 0) return { state, reply: `**${topic}** is already in the queue, ${place(taken)}.` };
  const mine = state.queue.findIndex((r) => r.user === user);
  const queue = [...state.queue];
  if (mine >= 0) {
    const [old] = queue.splice(mine, 1, { user, topic });
    return { state: { ...state, queue }, reply: `Changed your request from **${old.topic}** to **${topic}**, ${place(mine)}.` };
  }
  queue.push({ user, topic });
  return { state: { ...state, queue }, reply: `Added **${topic}** to the queue, ${place(queue.length - 1)}.` };
}

const place = (index) => (index === 0 ? "up next" : `with ${index} ahead of it`);

export function describeQueue(state, count = 5) {
  const lines = state.queue.map((r) => `**${r.topic}** (requested by <@${r.user}>)`);
  for (let i = Math.max(NAMES.indexOf(state.next), 0); lines.length < count; i++) lines.push(NAMES[i % NAMES.length]);
  return "**Coming up**\n" + lines.map((line, i) => `${i + 1}. ${line}`).join("\n");
}

const escape = (text) => text.replace(/([\\*_~`|])/g, "\\$1");

/** The Discord message: the pattern on top, then one linked card per level. */
export function toMessage(state) {
  const { request, topic } = upNext(state);
  const pattern = PATTERNS[NAMES.indexOf(topic)];
  const sent = Object.values(state.turns).reduce((a, b) => a + b, 0);
  const lines = [`## Pattern of the Day: ${topic}`];
  if (state.role) lines.push(`<@&${state.role}>`);
  if (request) lines.push(`Requested by <@${request.user}>`);
  lines.push(`**Spot it when** ${pattern.spot_it}`, "", CHEERS[sent % CHEERS.length]);
  return {
    content: lines.join("\n"),
    embeds: problemsFor(state, topic).map((p) => ({
      title: `${LEVELS[p.level][0]} ${p.level}: ${p.id}. ${escape(p.title)}`,
      url: `https://leetcode.com/problems/${p.slug}/`,
      color: LEVELS[p.level][1],
    })),
    allowed_mentions: { parse: [], roles: state.role ? [state.role] : [] }, // the requester isn't pinged
  };
}

const parts = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
});

/** The date and hour in New York at a moment (ms). */
export function newYork(ms) {
  const p = Object.fromEntries(parts.formatToParts(ms).map(({ type, value }) => [type, value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

/** The next moment after `ms` when it's `hour`:00 in New York, daylight saving included. */
export function nextAt(ms, hour) {
  const HOUR = 3_600_000;
  let t = (Math.floor(ms / HOUR) + 1) * HOUR;
  while (newYork(t).hour !== hour) t += HOUR;
  return t;
}
