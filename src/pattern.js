// What to post and when: no Discord calls or storage in here, only the rules.
import patterns from "../problems.json" with { type: "json" };
import { LESSONS } from "./lessons.js";

export const PATTERNS = patterns;
export const NAMES = patterns.map((p) => p.name);
export const LEVELS = { Easy: ["🟢", 0x00b8a3], Medium: ["🟡", 0xffc01e], Hard: ["🔴", 0xff375f] };
/** The week: one topic, a harder problem each time and more time to solve it. */
export const STEPS = [
  { kind: "Easy", offset: 0 }, // days after Monday
  { kind: "Medium", offset: 1 },
  { kind: "Hard", offset: 3 },
  { kind: "Review", offset: 6 },
];
/** What members can say about a problem. All of them keep a streak: trying is what counts. */
export const MARKS = {
  solved: { label: "Solved", emoji: "✅", style: 3 },
  help: { label: "Solved with help", emoji: "🤝", style: 1 },
  stuck: { label: "Stuck", emoji: "🧱", style: 2 },
};
const ZONE = "America/New_York";
const TOTAL_WEIGHT = patterns.reduce((sum, p) => sum + p.weight, 0);
const LISTED = 10; // people named in one line

/** A server's state. `monday` and `step` say which post is next, `topic`, `problems` and
 *  `connection` are the current week's. `turns` counts how often each category has come up (so it always moves on to
 *  new problems), `credit` drives the rotation, `queue` is [{ user, topic }]. */
export const newState = () => ({
  channel: null, hour: 9, role: null, monday: null, step: 0, topic: null, problems: [], connection: null, turns: {}, credit: {}, queue: [],
});

const patternOf = (topic) => PATTERNS[NAMES.indexOf(topic)];
export const problemOf = (topic, level, slug) => patternOf(topic)?.weeks.map((w) => w[level]).find((p) => p.slug === slug);

// --- Which category -----------------------------------------------------------------

// The first time round every category gets one week, the most common ones first.
const FIRST_ROUND = [...PATTERNS].sort((a, b) => b.weight - a.weight).map((p) => p.name);

/** After that, every category earns its weight each week and the one with the most credit goes,
 *  paying for the whole week: common ones come up more often, spread out rather than bunched. */
function rotate({ turns, credit }) {
  const unseen = FIRST_ROUND.find((name) => !turns[name]);
  if (unseen) return { topic: unseen, credit };
  const earned = Object.fromEntries(PATTERNS.map((p) => [p.name, (credit[p.name] ?? 0) + p.weight]));
  const topic = NAMES.reduce((best, name) => (earned[name] > earned[best] ? name : best));
  return { topic, credit: { ...earned, [topic]: earned[topic] - TOTAL_WEIGHT } };
}

/** The next week's topic: the oldest request, or else the rotation's next category. */
export function upNext(state) {
  // A category can be renamed or removed while a request for it waits.
  const request = state.queue.find((r) => NAMES.includes(r.topic)) ?? null;
  return { request, topic: request?.topic ?? rotate(state).topic };
}

/** The state once the next topic's week has begun. Requests don't cost the rotation its place. */
export function startWeek(state) {
  const { request, topic } = upNext(state);
  const turn = state.turns[topic] ?? 0;
  const { weeks } = patternOf(topic);
  const { connection, ...problems } = weeks[turn % weeks.length];
  return {
    ...state,
    topic,
    problems: Object.keys(LEVELS).map((level) => ({ level, ...problems[level] })),
    connection,
    turns: { ...state.turns, [topic]: turn + 1 },
    credit: request ? state.credit : rotate(state).credit,
    queue: state.queue.filter((r) => r !== request && NAMES.includes(r.topic)),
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

const place = (index) => (index === 0 ? "up next week" : `with ${index} ahead of it`);

/** This week's topic and the next ones: five, or as many as it takes to show every request. */
export function describeQueue(state) {
  const lines = [];
  if (state.step > 0) lines.push(`This week: **${state.topic}**`);
  let monday = state.step > 0 ? addDays(state.monday, 7) : state.monday;
  for (let n = 0; n < 5 || state.queue.length; n++, monday = addDays(monday, 7)) {
    const { request, topic } = upNext(state);
    lines.push(`${shortDate(monday)}: ` + (request ? `**${topic}** (requested by <@${request.user}>)` : topic));
    state = startWeek(state);
  }
  return `**Topics, week by week**\n${lines.join("\n")}`;
}

// --- When ---------------------------------------------------------------------------

/** The state with its next post in the current week, whatever was missed before. */
export function catchUp(state, day) {
  return day >= addDays(state.monday, 7) ? { ...state, monday: mondayFrom(day), step: 0 } : state;
}

/** Whether the next post is due at `day`, `hour`. */
export function isDue(state, { day, hour }) {
  const due = addDays(state.monday, STEPS[state.step].offset);
  return day > due || (day === due && hour >= state.hour);
}

/** The state after the current step has been taken care of. */
export function nextStep(state) {
  const step = state.step + 1;
  return step < STEPS.length ? { ...state, step } : { ...state, step: 0, monday: addDays(state.monday, 7) };
}

/** When the time for the current step's problem is up: when the next post comes, in ms. */
function deadline(state) {
  const next = nextStep(state);
  return timeAt(addDays(next.monday, STEPS[next.step].offset), state.hour);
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

/** When it's `hour`:00 in New York on a date. */
export function timeAt(day, hour) {
  let t = nextAt(utc(day).getTime(), hour);
  while (newYork(t).day < day) t = nextAt(t, hour);
  return t;
}

const utc = (day) => new Date(`${day}T00:00:00Z`);
const shortDate = (day) => utc(day).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
export const addDays = (day, n) => new Date(utc(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);
/** `day` if it's a Monday, or else the next one. */
export const mondayFrom = (day) => addDays(day, (8 - utc(day).getUTCDay()) % 7);

// --- Looking back -------------------------------------------------------------------

/** How many posts in a row someone marked. `posts` are ids, newest first. The newest is still
 *  open, so it doesn't break a streak. */
export function streak(posts, marked) {
  let count = 0;
  for (const [i, id] of posts.entries()) {
    if (marked.has(id)) count++;
    else if (i > 0) break;
  }
  return count;
}

/** The problem from an earlier week that gave people the most trouble, or null in the first
 *  week. `history` has a row per problem: { level, slug, topic, review, marks: { mark: users } }.
 *  One that was already reviewed only comes back when there's nothing else. */
export function pickReview(history, topic) {
  const known = history.filter((r) => !r.review && r.topic !== topic && problemOf(r.topic, r.level, r.slug));
  const reviewed = new Set(history.filter((r) => r.review).map((r) => r.slug));
  const fresh = known.filter((r) => !reviewed.has(r.slug));
  const trouble = ({ marks }) => 2 * marks.stuck.length + marks.help.length;
  const [pick] = (fresh.length ? fresh : known) // the sort is stable: between equals, the oldest
    .sort((a, b) => trouble(b) - trouble(a) || a.marks.solved.length - b.marks.solved.length);
  return pick ? { level: pick.level, topic: pick.topic, ...problemOf(pick.topic, pick.level, pick.slug) } : null;
}

/** The week in numbers and what its problems had in common. That stays behind a spoiler, for people
 *  still catching up. `week` has the same rows as `history`, `streaks` is a Map by user. */
export function recap({ topic, connection }, week, streaks) {
  const lines = [`## Week in Review: ${topic}`];
  const solvers = week.map((r) => [...r.marks.solved, ...r.marks.help]);
  if (week.some((r) => Object.values(r.marks).flat().length)) {
    lines.push("**Solved:** " + week.map((r, i) => `${LEVELS[r.level][0]} ${solvers[i].length}`).join("  "));
    const all = week.length === 3 ? solvers[0].filter((user) => solvers.every((s) => s.includes(user))) : [];
    if (all.length) lines.push(`**Did all three:** 🏆 ${people(all)}`);
    const top = [...streaks].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (top.length) lines.push(`**Top streaks:** ${top.map(([user, n]) => `<@${user}> 🔥 ${n}`).join(", ")}`);
  } else {
    lines.push("Nobody marked a problem this week. Press a button under one once you've tried it, even if you got stuck!");
  }
  lines.push("", `**What to remember:** ${LESSONS[topic]?.takeaway ?? "What did the three problems have in common?"}`);
  if (connection) lines.push("", `**How they connect:** ||${escape(connection)}||`);
  return lines.join("\n");
}

const people = (users) =>
  users.slice(0, LISTED).map((u) => `<@${u}>`).join(", ") + (users.length > LISTED ? ` and ${users.length - LISTED} more` : "");

// --- Messages -----------------------------------------------------------------------
// Each is { payload, thread?: name, problem?: { level, slug, topic, review } }. The buttons need
// the problem's id, so they're added when it's saved.

const escape = (text) => text.replace(/([\\*_~`|])/g, "\\$1");
const mentions = (role) => ({ parse: [], roles: role ? [role] : [] });
const ping = (role) => (role ? `\n<@&${role}>` : "");

// Small reminders of how it works, for people who missed the welcome. "-#" is Discord's small text.
const WEEK_REMINDER = "-# One topic a week: lesson and easy problem today, medium on Tuesday, hard on Thursday, review on Sunday. Request a topic with `/topic`.";
const BUTTON_REMINDER = "Tried it? Press a button. Stuck counts for your streak too, and late is fine.";

export function welcome(state) {
  return {
    payload: {
      content: `## Learn LeetCode patterns, one a week
Every week has one topic. You get a short lesson, then three problems that build on it, each a step up from the last:

**Monday:** the lesson and an easy problem, 1 day to solve it
**Tuesday:** a medium problem, 2 days
**Thursday:** a hard problem, 3 days
**Sunday:** a look back and, from the second week on, an earlier problem to test yourself

New here? Start with the lesson and the easy one, and go as far as you can. Late is fine: every problem stays open.

Under each problem, say how it went: ✅ **Solved**, 🤝 **Solved with help** (a hint, the thread, a solution) or 🧱 **Stuck**. All three keep your streak going, because trying is what counts. Names show for solves only.

Use \`/topic\` to request a topic and \`/queue\` to see what's coming. The first week starts <t:${timeAt(state.monday, state.hour) / 1000}:F>.`,
      allowed_mentions: mentions(null),
    },
  };
}

/** The messages for the current step. On Monday, `state` has to be in its new week already. */
export function messagesFor(state, { request, week, history, streaks }) {
  const { kind } = STEPS[state.step];
  const until = `<t:${deadline(state) / 1000}:R>`;
  if (kind === "Review") {
    const messages = [{ payload: { content: recap(state, week, streaks) + ping(state.role), allowed_mentions: mentions(state.role) } }];
    const pick = pickReview(history, state.topic);
    if (pick) messages.push(problemMessage(pick, "**Guess the pattern!** This one is from an earlier week. Name its pattern before you open the spoiler.", { review: true }));
    return messages;
  }
  const problem = { topic: state.topic, ...state.problems.find((p) => p.level === kind) };
  if (kind === "Easy") {
    return [lessonMessage(state, request), problemMessage(problem, `Read the lesson above, then try this one. The next problem comes ${until}.`)];
  }
  const intro = kind === "Medium"
    ? `This builds on Monday's problem. What carries over? The hard one comes ${until}.`
    : `This builds on Tuesday's problem. What carries over? Even 20 honest minutes count. The review is ${until}.`;
  return [problemMessage(problem, `**${state.topic}:** ${intro}`, { role: state.role })];
}

function lessonMessage(state, request) {
  const { idea, example, code, link } = LESSONS[state.topic];
  return {
    thread: `📖 ${state.topic}: questions about the lesson`,
    payload: {
      content: `## This Week: ${state.topic}` + (request ? `\nRequested by <@${request.user}>` : "") + `\n${WEEK_REMINDER}` + ping(state.role),
      embeds: [{
        title: "The lesson",
        description: `${idea}\n\n**Spot it when** ${patternOf(state.topic).spot_it}\n\n**Example:** ${example}\n\`\`\`py\n${code}\n\`\`\`\n[Read more](${link})`,
        color: 0x5865f2,
      }],
      allowed_mentions: mentions(state.role),
    },
  };
}

function problemMessage(p, intro, { review = false, role = null } = {}) {
  const lines = [`Hint: ||${escape(p.hint)}||`];
  if (review) lines.unshift(`Which pattern is it? ||${p.topic}||`);
  return {
    problem: { level: p.level, slug: p.slug, topic: p.topic, review },
    thread: `${LEVELS[p.level][0]} ${p.id}. ${p.title}${review ? " (review)" : ""}`.slice(0, 100),
    payload: {
      content: intro + ping(role),
      embeds: [{
        title: `${LEVELS[p.level][0]} ${p.level}: ${p.id}. ${escape(p.title)}`,
        url: `https://leetcode.com/problems/${p.slug}/`,
        description: lines.join("\n"),
        color: LEVELS[p.level][1],
        footer: { text: BUTTON_REMINDER },
      }],
      allowed_mentions: mentions(role),
    },
  };
}

/** The buttons under a problem, with how many pressed each. */
export function buttons(id, marks) {
  return [{ type: 1, components: Object.entries(MARKS).map(([mark, { label, emoji, style }]) => ({
    type: 2, style, emoji: { name: emoji }, custom_id: `mark:${id}:${mark}`,
    label: marks?.[mark].length ? `${label} (${marks[mark].length})` : label,
  })) }];
}

/** The lines under a problem: who solved it, and only how many are stuck. */
export function markFields(marks) {
  const solvers = [...marks.solved, ...marks.help];
  const fields = [];
  if (solvers.length) fields.push({ name: `Solved by ${solvers.length}`, value: people(solvers) });
  if (marks.stuck.length) fields.push({ name: `Stuck: ${marks.stuck.length}`, value: "Solved it? Leave a tip in the thread." });
  return fields;
}

/** The private note after pressing a button. */
export function noteFor(mark, days) {
  const note = {
    solved: "Nice work!",
    help: "That counts! Try it again from scratch in a few days to make it stick.",
    stuck: "Thanks for trying, that's how it starts. Open the hint or ask in the thread. If you get there later, just press another button.",
  }[mark];
  return !note ? "Took that back." : note + (days > 1 ? ` 🔥 ${days} in a row.` : "");
}
