// What to post and when: no Discord calls or storage in here, only the rules.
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
const TOTAL_WEIGHT = patterns.reduce((sum, p) => sum + p.weight, 0);
const MIN_REVIEW_DAYS = 3; // a review needs a few posts to look back on
/** The choices for /setup's `days`: weekdays (Monday is 1) that bring a new pattern.
 *  Sunday is never one of them: it's for reviews. */
export const SCHEDULES = {
  "Monday, Wednesday and Friday": [1, 3, 5],
  "Tuesday and Thursday": [2, 4],
  "Mondays only": [1],
  "Weekdays": [1, 2, 3, 4, 5],
  "Every day but Sunday": [1, 2, 3, 4, 5, 6],
};
export const DEFAULT_SCHEDULE = "Monday, Wednesday and Friday";
const LISTED = 10; // people named in one line

/** A server's state. `credit` drives the rotation, `turns` counts how often each category
 *  has come up (so it always moves on to new problems), `queue` is [{ user, topic }]. */
export const newState = () => ({ channel: null, hour: 9, days: SCHEDULES[DEFAULT_SCHEDULE], role: null, lastPosted: "", credit: {}, turns: {}, queue: [] });

const patternOf = (topic) => PATTERNS[NAMES.indexOf(topic)];
const problemOf = (topic, level, slug) => patternOf(topic)?.[level].find((p) => p.slug === slug);

// --- Which category -----------------------------------------------------------------

/** The rotation's next category. Every category earns its weight each turn and the one with
 *  the most credit goes, paying for the whole turn: common ones come up more often, and
 *  their turns are spread out rather than bunched. */
function rotate(credit) {
  const earned = Object.fromEntries(PATTERNS.map((p) => [p.name, (credit[p.name] ?? 0) + p.weight]));
  const topic = NAMES.reduce((best, name) => (earned[name] > earned[best] ? name : best));
  return { topic, credit: { ...earned, [topic]: earned[topic] - TOTAL_WEIGHT } };
}

/** What goes out next: the oldest request, or else the rotation's next category. */
export function upNext(state) {
  // A category can be renamed or removed while a request for it waits.
  const request = state.queue.find((r) => NAMES.includes(r.topic)) ?? null;
  return { request, topic: request?.topic ?? rotate(state.credit).topic };
}

export function problemsFor(state, topic) {
  const turn = state.turns[topic] ?? 0;
  return Object.keys(LEVELS).map((level) => {
    const problems = patternOf(topic)[level];
    return { level, topic, ...problems[turn % problems.length] };
  });
}

/** The state after posting. Requests don't cost the rotation its place. */
export function advance(state, { request, topic }) {
  const isRequest = (r) => request && r.user === request.user && r.topic === request.topic;
  return {
    ...state,
    credit: request ? state.credit : rotate(state.credit).credit,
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

/** What a day brings: "pattern", "review" or null. `posts` is how many days have been
 *  posted since the last review. */
export function dayKind(state, day, posts) {
  const weekday = utc(day).getUTCDay();
  if (weekday === 0) return posts >= MIN_REVIEW_DAYS ? "review" : null;
  return state.days.includes(weekday) ? "pattern" : null;
}

/** The next posts from `day` on: five, or as many as it takes to show every request. */
export function describeQueue(state, day, posts) {
  const lines = [];
  for (; lines.length < 5 || state.queue.length; day = addDays(day, 1)) {
    const kind = dayKind(state, day, posts);
    if (!kind) continue;
    if (kind === "review") {
      lines.push(`${shortDate(day)}: Review day`);
      posts = 0;
      continue;
    }
    const next = upNext(state);
    lines.push(`${shortDate(day)}: ` + (next.request ? `**${next.topic}** (requested by <@${next.request.user}>)` : next.topic));
    state = advance(state, next);
    posts++;
  }
  return `**Coming up**\n${lines.join("\n")}`;
}

// --- Review day ---------------------------------------------------------------------

/** For each level, the problem since the last review that the fewest people solved, from different
 *  categories so that there's a pattern to guess. `week` is one row per problem posted:
 *  { day, level, slug, topic, users }. Returns null when there's too little to look back on. */
export function pickReview(week) {
  const rows = week.filter((r) => problemOf(r.topic, r.level, r.slug));
  if (new Set(rows.map((r) => r.day)).size < MIN_REVIEW_DAYS) return null;
  const used = new Set();
  const picks = {};
  for (const level of Object.keys(LEVELS).reverse()) { // the hard one gets first choice
    const ranked = rows.filter((r) => r.level === level)
      .sort((a, b) => used.has(a.topic) - used.has(b.topic) || a.users.length - b.users.length || (a.day < b.day ? -1 : 1));
    if (!ranked.length) return null;
    const [{ topic, slug }] = ranked;
    used.add(topic);
    picks[level] = { level, topic, ...problemOf(topic, level, slug) };
  }
  return Object.keys(LEVELS).map((level) => picks[level]);
}

/** How many posting days in a row someone solved at least one problem. `days` is every posting
 *  day, newest first. Today only counts once solved: until then it doesn't break a streak. */
export function streak(days, solved, today) {
  let count = 0;
  for (const day of days) {
    if (solved.has(day)) count++;
    else if (day !== today) break;
  }
  return count;
}

export function recap(week, streaks) {
  const topics = [...new Set(week.map((r) => r.topic))];
  const solves = week.reduce((sum, r) => sum + r.users.length, 0);
  const lines = ["## Weekly Recap", `**Patterns:** ${topics.join(", ")}`];
  if (!solves) return [...lines, "No solves marked yet. Press **Solved** under a problem when you finish it!"].join("\n");

  const people = new Set(week.flatMap((r) => r.users));
  lines.push(`**Solved:** ${solves} by ${people.size} ${people.size === 1 ? "person" : "people"}`);
  const top = [...streaks].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (top.length) lines.push(`**Top streaks:** ${top.map(([user, n]) => `<@${user}> 🔥 ${n}`).join(", ")}`);
  const sweeps = new Map();
  for (const day of new Set(week.map((r) => r.day))) {
    const [first, ...rest] = week.filter((r) => r.day === day);
    for (const user of first.users) {
      if (rest.every((r) => r.users.includes(user))) sweeps.set(user, (sweeps.get(user) ?? 0) + 1);
    }
  }
  const swept = [...sweeps].sort((a, b) => b[1] - a[1]).map(([user, n]) => `<@${user}>` + (n > 1 ? ` (${n} days)` : ""));
  if (swept.length) lines.push(`**Did all three:** 🏆 ${list(swept)}`);
  return lines.join("\n");
}

const list = (names) => names.slice(0, LISTED).join(", ") + (names.length > LISTED ? ` and ${names.length - LISTED} more` : "");

// --- Messages -----------------------------------------------------------------------

const escape = (text) => text.replace(/([\\*_~`|])/g, "\\$1");

const header = (content, role) => ({
  payload: { content: role ? `${content}\n<@&${role}>` : content, allowed_mentions: { parse: [], roles: role ? [role] : [] } },
});

/** The content and button under a problem, which show who solved it. */
export function solvedParts(day, level, users) {
  return {
    content: users.length ? `✅ Solved by ${list(users.map((u) => `<@${u}>`))}` : "",
    components: [{ type: 1, components: [
      { type: 2, style: 3, label: users.length ? `Solved (${users.length})` : "Solved", custom_id: `solved:${day}:${level}` },
    ] }],
    allowed_mentions: { parse: [] },
  };
}

function problemMessage(day, p, review) {
  const lines = [`Hint: ||${escape(p.hint)}||`];
  if (review) lines.unshift(`Which pattern is it? ||${p.topic}||`);
  return {
    problem: { level: p.level, slug: p.slug, topic: p.topic },
    thread: `${LEVELS[p.level][0]} ${p.id}. ${p.title}${review ? " (review)" : ""}`.slice(0, 100),
    payload: {
      ...solvedParts(day, p.level, []),
      embeds: [{
        title: `${LEVELS[p.level][0]} ${p.level}: ${p.id}. ${escape(p.title)}`,
        url: `https://leetcode.com/problems/${p.slug}/`,
        description: lines.join("\n"),
        color: LEVELS[p.level][1],
      }],
    },
  };
}

/** A normal post: the pattern on top, then a message per problem. */
export function dailyMessages(state, day) {
  const { request, topic } = upNext(state);
  const sent = Object.values(state.turns).reduce((a, b) => a + b, 0);
  const lines = [`## Pattern of the Day: ${topic}`];
  if (request) lines.push(`Requested by <@${request.user}>`);
  lines.push(`**Spot it when** ${patternOf(topic).spot_it}`, "", CHEERS[sent % CHEERS.length]);
  return [header(lines.join("\n"), state.role), ...problemsFor(state, topic).map((p) => problemMessage(day, p, false))];
}

/** Review day: the week in numbers, then three problems whose pattern you have to guess. */
export function reviewMessages(state, day, picks, week, streaks) {
  const lines = [recap(week, streaks), "", "## Review Day: Guess the Pattern",
    "These three got the fewest solves since the last review, and each uses a different pattern. Name it before you open the spoiler, then try all three!"];
  return [header(lines.join("\n"), state.role), ...picks.map((p) => problemMessage(day, p, true))];
}

// --- Dates --------------------------------------------------------------------------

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

const utc = (day) => new Date(`${day}T00:00:00Z`);
const shortDate = (day) => utc(day).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const addDays = (day, n) => new Date(utc(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);
