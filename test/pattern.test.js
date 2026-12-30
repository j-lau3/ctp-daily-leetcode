import assert from "node:assert/strict";
import { test } from "node:test";
import * as p from "../src/pattern.js";

const MONDAY = "2027-01-04";
const start = () => ({ ...p.newState(), channel: "c", monday: MONDAY });
const ROUND = p.NAMES.length;
const TOTAL = p.PATTERNS.reduce((sum, c) => sum + c.weight, 0);

function weeks(length, state = start()) {
  return Array.from({ length }, () => (state = p.startWeek(state)));
}

test("every category gets a week first, common ones before rare ones", () => {
  const topics = weeks(ROUND).map((s) => s.topic);
  assert.deepEqual([...topics].sort(), [...p.NAMES].sort());
  const weights = topics.map((t) => p.PATTERNS.find((c) => c.name === t).weight);
  assert.deepEqual(weights, [...weights].sort((a, b) => b - a));
});

test("after that they come up as often as their weight, spread out", () => {
  const topics = weeks(ROUND + TOTAL).slice(ROUND).map((s) => s.topic);
  for (const { name, weight } of p.PATTERNS) assert.equal(topics.filter((t) => t === name).length, weight, name);
  topics.forEach((topic, i) => assert.notEqual(topic, topics[i + 1]));
});

test("no problem repeats in the first round and the one after", () => {
  const slugs = weeks(ROUND + TOTAL).flatMap((s) => s.problems.filter((x) => x.level !== "Easy").map((x) => x.slug));
  assert.equal(new Set(slugs).size, slugs.length);
});

test("requests go first, oldest first, and the rotation resumes where it was", () => {
  const usual = weeks(3).map((s) => s.topic);
  let state = p.startWeek(start());
  state = p.addRequest(state, "1", "Graphs").state;
  state = p.addRequest(state, "2", "Tries").state;
  assert.deepEqual(weeks(4, state).map((s) => s.topic), ["Graphs", "Tries", usual[1], usual[2]]);
});

test("one waiting request each, and no topic twice", () => {
  let { state, reply } = p.addRequest(p.newState(), "1", "Graphs");
  assert.match(reply, /Added \*\*Graphs\*\*.*up next/);
  ({ state } = p.addRequest(state, "2", "Tries"));
  ({ state, reply } = p.addRequest(state, "1", "Stack"));
  assert.match(reply, /from \*\*Graphs\*\* to \*\*Stack\*\*/);
  ({ state, reply } = p.addRequest(state, "3", "Tries"));
  assert.match(reply, /already in the queue, with 1 ahead/);
  assert.deepEqual(state.queue, [{ user: "1", topic: "Stack" }, { user: "2", topic: "Tries" }]);
});

test("categories that no longer exist are skipped", () => {
  const state = { ...start(), queue: [{ user: "1", topic: "Gone" }] };
  assert.equal(p.upNext(state).request, null);
  assert.deepEqual(p.startWeek(state).queue, []);
});

test("posts are due on Monday, Tuesday, Thursday and Sunday, from the hour on", () => {
  let state = start();
  const due = (day, hour = 9) => p.isDue(state, { day, hour });
  for (const day of ["2027-01-04", "2027-01-05", "2027-01-07", "2027-01-10", "2027-01-11"]) {
    assert.ok(!due(p.addDays(day, -1), 23), day);
    assert.ok(!due(day, 8), day);
    assert.ok(due(day), day);
    state = p.nextStep(state);
  }
});

test("after a long outage it starts fresh on a Monday", () => {
  const state = { ...start(), step: 2 };
  assert.equal(p.catchUp(state, "2027-01-10"), state);
  assert.deepEqual([p.catchUp(state, "2027-01-11"), p.catchUp(state, "2027-01-13")].map((s) => [s.monday, s.step]),
    [["2027-01-11", 0], ["2027-01-18", 0]]);
});

test("New York time holds through daylight saving changes", () => {
  const next = (iso) => new Date(p.nextAt(Date.parse(iso), 9)).toISOString();
  assert.equal(next("2026-12-30T13:59:59Z"), "2026-12-30T14:00:00.000Z");
  assert.equal(next("2026-12-30T14:00:00Z"), "2026-12-31T14:00:00.000Z");
  assert.equal(next("2027-03-13T14:00:00Z"), "2027-03-14T13:00:00.000Z"); // clocks go forward
  assert.equal(next("2027-11-06T13:00:00Z"), "2027-11-07T14:00:00.000Z"); // and back
  for (const hour of [0, 9, 19, 23]) assert.deepEqual(p.newYork(p.timeAt("2027-07-04", hour)), { day: "2027-07-04", hour });
  assert.equal(p.mondayFrom("2027-01-04"), "2027-01-04");
  assert.equal(p.mondayFrom("2027-01-05"), "2027-01-11");
  assert.equal(p.mondayFrom("2027-01-10"), "2027-01-11");
});

const none = { week: [], history: [], streaks: new Map() };

test("Monday brings the lesson and the easy problem, then one problem at a time", () => {
  let state = p.startWeek({ ...start(), role: "7", queue: [{ user: "5", topic: "Tries" }] });
  const [lesson, easy] = p.messagesFor(state, { ...none, request: { user: "5" } });
  assert.match(lesson.payload.content, /^## This Week: Tries\nRequested by <@5>\n-# One topic a week: .+\n<@&7>$/);
  assert.match(easy.payload.embeds[0].footer.text, /Press a button/);
  assert.deepEqual(lesson.payload.allowed_mentions, { parse: [], roles: ["7"] });
  assert.match(easy.payload.content, /next problem comes <t:1799157600:R>/); // Tuesday 9:00
  assert.deepEqual(easy.payload.allowed_mentions.roles, []); // one ping a day
  state = p.nextStep(state);
  const medium = p.messagesFor(state, none);
  assert.deepEqual(medium.map((m) => m.problem.level), ["Medium"]);
  assert.match(medium[0].payload.content, /builds on Monday's problem\. .*hard one comes <t:1799330400:R>.*\n<@&7>/); // Thursday
  const [hard] = p.messagesFor(p.nextStep(state), none);
  assert.match(hard.payload.content, /builds on Tuesday's problem\. .*review is <t:1799589600:R>/); // Sunday
});

test("every lesson and problem fits in a message", () => {
  for (const topic of p.NAMES) {
    const state = p.startWeek({ ...start(), role: "1", queue: [{ user: "1", topic }] });
    const messages = [0, 1, 2].flatMap((step) => p.messagesFor({ ...state, step }, { ...none, request: null }));
    assert.equal(messages.length, 4);
    for (const { payload, thread } of messages) {
      assert.ok(payload.content.length <= 2000);
      assert.ok(payload.embeds[0].description.length <= 4096);
      assert.ok(thread.length <= 100);
    }
    for (const m of messages.slice(1)) assert.match(m.payload.embeds[0].description, /^Hint: \|\|[^|]{10,}\|\|$/);
  }
  assert.ok(p.welcome(start()).payload.content.length <= 2000);
});

const row = (topic, level, marks = {}, review = 0) => ({
  topic, level, review, slug: p.PATTERNS.find((c) => c.name === topic).weeks[0][level].slug,
  marks: { solved: [], help: [], stuck: [], ...marks },
});

test("the review brings back what gave the most trouble in earlier weeks", () => {
  const history = [
    row("Stack", "Easy", { solved: ["1", "2"] }), row("Stack", "Hard", { solved: ["1"], stuck: ["2"] }),
    row("Trees", "Medium", { help: ["1", "2", "3"] }), row("Graphs", "Hard", { stuck: ["1", "2", "3"] }),
  ];
  const pick = (h, topic) => { const x = p.pickReview(h, topic); return x && [x.topic, x.level]; };
  assert.deepEqual(pick(history, "Graphs"), ["Trees", "Medium"]); // never this week's own topic
  assert.deepEqual(pick([...history, row("Trees", "Medium", {}, 1)], "Graphs"), ["Stack", "Hard"]); // nor one twice
  assert.equal(pick([row("Graphs", "Easy")], "Graphs"), null); // the first week
  assert.deepEqual(pick([row("Stack", "Easy"), row("Stack", "Easy", {}, 1)], "Graphs"), ["Stack", "Easy"]);
});

test("the recap names solvers, but not who got stuck", () => {
  const week = [row("Stack", "Easy", { solved: ["1", "2"] }), row("Stack", "Medium", { solved: ["1"], stuck: ["9"] }), row("Stack", "Hard", { help: ["1"], stuck: ["9"] })];
  const text = p.recap({ topic: "Stack", connection: "All three wait." }, week, new Map([["1", 3], ["2", 1]]));
  assert.match(text, /\*\*Solved:\*\* 🟢 2  🟡 1  🔴 1\n\*\*Did all three:\*\* 🏆 <@1>\n\*\*Top streaks:\*\* <@1> 🔥 3\n/);
  assert.match(text, /\*\*How they connect:\*\* \|\|All three wait\.\|\|$/);
  assert.ok(!text.includes("<@9>"));
  assert.match(p.recap({ topic: "Stack" }, [row("Stack", "Easy")], new Map()), /Nobody marked/);
  const fields = p.markFields(week[1].marks);
  assert.deepEqual(fields.map((f) => f.name), ["Solved by 1", "Stuck: 1"]);
  assert.ok(!JSON.stringify(fields).includes("<@9>"));
});

test("a big server's recap and problems still fit", () => {
  const users = Array.from({ length: 300 }, (_, i) => String(10n ** 18n + BigInt(i)));
  const week = Object.keys(p.LEVELS).map((level) => row("Dynamic Programming", level, { solved: users }));
  assert.ok(p.recap({ topic: "Dynamic Programming", connection: "x".repeat(200) }, week, new Map(users.map((u) => [u, 99]))).length <= 1900);
  assert.ok(p.markFields(week[0].marks)[0].value.length <= 1024);
});

test("a streak counts posts, and the newest one doesn't break it", () => {
  assert.equal(p.streak([4, 3, 2, 1], new Set([3, 2])), 2);
  assert.equal(p.streak([5, 4, 3, 2], new Set([3, 2])), 0);
  assert.equal(p.streak([4, 3, 2, 1], new Set([4, 2])), 1);
});

test("every week has a connection that fits, and only an easy problem can open two weeks of a category", () => {
  const seen = new Map();
  for (const { name, weeks } of p.PATTERNS) for (const week of weeks) {
    assert.ok(week.connection.length >= 40 && week.connection.length <= 200, week.connection);
    for (const level of Object.keys(p.LEVELS)) {
      const { slug } = week[level];
      if (seen.has(slug)) assert.deepEqual([level, seen.get(slug)], ["Easy", name], slug);
      seen.set(slug, name);
    }
  }
});

test("the dropdown fits Discord's 25 choices", () => {
  assert.ok(p.NAMES.length <= 25);
});

