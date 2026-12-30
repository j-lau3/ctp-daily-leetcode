import assert from "node:assert/strict";
import { test } from "node:test";
import * as p from "../src/pattern.js";

const DAY = "2027-01-04"; // a Monday
const step = (state) => p.advance(state, p.upNext(state));
const TOTAL = p.PATTERNS.reduce((sum, c) => sum + c.weight, 0);

function rotation(length, state = p.newState()) {
  return Array.from({ length }, () => {
    const { topic } = p.upNext(state);
    const slugs = p.problemsFor(state, topic).map((x) => x.slug);
    state = step(state);
    return { topic, slugs };
  });
}

test("categories come up as often as their weight, spread out", () => {
  const topics = rotation(TOTAL).map((r) => r.topic);
  for (const { name, weight } of p.PATTERNS) assert.equal(topics.filter((t) => t === name).length, weight, name);
  topics.forEach((topic, i) => assert.notEqual(topic, topics[i + 1]));
  assert.deepEqual(rotation(2 * TOTAL).slice(TOTAL).map((r) => r.topic), topics);
});

test("no problem repeats for two rounds", () => {
  const slugs = rotation(2 * TOTAL).flatMap((r) => r.slugs);
  assert.equal(new Set(slugs).size, slugs.length);
});

test("requests go first, oldest first, and the rotation resumes where it was", () => {
  const usual = rotation(3).map((r) => r.topic);
  let state = step(p.newState());
  state = p.addRequest(state, "1", "Graphs").state;
  state = p.addRequest(state, "2", "Tries").state;
  assert.deepEqual(rotation(4, state).map((r) => r.topic), ["Graphs", "Tries", usual[1], usual[2]]);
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

test("a request made while a post goes out is kept", () => {
  const before = p.addRequest(p.newState(), "1", "Graphs").state;
  const posting = p.upNext(before);
  const during = p.addRequest(before, "2", "Tries").state;
  assert.deepEqual(p.advance(during, posting).queue, [{ user: "2", topic: "Tries" }]);
});

test("categories that no longer exist are skipped", () => {
  const state = { ...p.newState(), credit: { Gone: 99 }, queue: [{ user: "1", topic: "Gone too" }] };
  assert.deepEqual(p.upNext(state), { request: null, topic: p.NAMES[0] });
  assert.deepEqual(step(state).queue, []);
});

test("the messages", () => {
  const [top, easy] = p.dailyMessages(p.newState(), DAY);
  assert.ok(top.payload.content.startsWith("## Pattern of the Day: Array / String\n**Spot it when** "));
  assert.deepEqual(top.payload.allowed_mentions, { parse: [], roles: [] });
  assert.equal(easy.thread, "🟢 1768. Merge Strings Alternately");
  assert.equal(easy.payload.embeds[0].url, "https://leetcode.com/problems/merge-strings-alternately/");
  const [asked] = p.dailyMessages({ ...p.newState(), role: "7", queue: [{ user: "5", topic: "Tries" }] }, DAY);
  assert.match(asked.payload.content, /Tries\nRequested by <@5>\n/);
  assert.match(asked.payload.content, /\n<@&7>$/);
  assert.deepEqual(asked.payload.allowed_mentions, { parse: [], roles: ["7"] });
});

test("every post fits, encourages all three and has a hint per problem", () => {
  for (const topic of p.NAMES) {
    for (let n = 0; n < p.CHEERS.length; n++) {
      const [top, ...problems] = p.dailyMessages({ ...p.newState(), turns: { x: n }, queue: [{ user: "1", topic }] }, DAY);
      assert.ok(top.payload.content.length <= 2000);
      assert.match(top.payload.content, /all three/i);
      for (const m of problems) assert.match(m.payload.embeds[0].description, /^Hint: \|\|[^|]{10,}\|\|$/);
    }
  }
});

const posted = (day, topic, users = [[], [], []]) => Object.keys(p.LEVELS).map((level, i) => {
  const { slug } = p.PATTERNS.find((c) => c.name === topic)[level][0];
  return { day, level, slug, topic, users: users[i] };
});

test("a review picks the least solved, from different patterns", () => {
  const week = [
    ...posted("2027-01-04", "Stack", [["1"], ["1", "2"], []]),
    ...posted("2027-01-06", "Graphs", [["1", "2"], ["1"], ["1"]]),
    ...posted("2027-01-08", "Trees", [["1", "2", "3"], ["1", "2", "3"], ["1", "2"]]),
  ];
  assert.deepEqual(p.pickReview(week).map((x) => x.topic), ["Trees", "Graphs", "Stack"]);
  assert.equal(p.pickReview(week.slice(0, 6)), null); // two posts are too few
});

test("a streak counts posts, and today's doesn't break it until it's over", () => {
  const days = ["2027-01-08", "2027-01-06", "2027-01-04", "2027-01-01"];
  assert.equal(p.streak(days, new Set(["2027-01-06", "2027-01-04"]), "2027-01-08"), 2);
  assert.equal(p.streak(days, new Set(["2027-01-06", "2027-01-04"]), "2027-01-09"), 0);
  assert.equal(p.streak(days, new Set(["2027-01-08", "2027-01-04"]), "2027-01-08"), 1);
});

test("a busy week still fits in a message", () => {
  const users = Array.from({ length: 200 }, (_, i) => String(10n ** 18n + BigInt(i)));
  const week = ["04", "05", "06", "07", "08", "09"].flatMap((d, i) => posted(`2027-01-${d}`, p.NAMES[i], [users, users, users]));
  const [top] = p.reviewMessages({ ...p.newState(), role: "7" }, "2027-01-10", p.pickReview(week), week, new Map(users.map((u) => [u, 6])));
  assert.ok(top.payload.content.length <= 2000, `${top.payload.content.length}`);
  assert.ok(p.solvedParts(DAY, "Easy", users).content.length <= 2000);
});

test("the queue shows the chosen days", () => {
  const lines = (days, posts) => p.describeQueue({ ...p.newState(), days }, DAY, posts).split("\n").slice(1).map((l) => l.split(":")[0]);
  assert.deepEqual(lines([1, 3, 5], 0), ["Mon, Jan 4", "Wed, Jan 6", "Fri, Jan 8", "Sun, Jan 10", "Mon, Jan 11"]);
  assert.deepEqual(lines([1], 0), ["Mon, Jan 4", "Mon, Jan 11", "Mon, Jan 18", "Sun, Jan 24", "Mon, Jan 25"]);
});

test("no problem is listed twice, and the dropdown fits Discord's 25 choices", () => {
  const slugs = p.PATTERNS.flatMap((c) => Object.keys(p.LEVELS).flatMap((l) => c[l].map((x) => x.slug)));
  assert.equal(new Set(slugs).size, slugs.length);
  assert.ok(p.NAMES.length <= 25);
});

test("the daily hour holds through daylight saving changes", () => {
  const next = (iso) => new Date(p.nextAt(Date.parse(iso), 9)).toISOString();
  assert.equal(next("2026-12-30T13:59:59Z"), "2026-12-30T14:00:00.000Z");
  assert.equal(next("2026-12-30T14:00:00Z"), "2026-12-31T14:00:00.000Z");
  assert.equal(next("2027-03-13T14:00:00Z"), "2027-03-14T13:00:00.000Z"); // clocks go forward
  assert.equal(next("2027-11-06T13:00:00Z"), "2027-11-07T14:00:00.000Z"); // and back
  assert.deepEqual(p.newYork(Date.parse("2026-12-31T04:59:00Z")), { day: "2026-12-30", hour: 23 });
});
