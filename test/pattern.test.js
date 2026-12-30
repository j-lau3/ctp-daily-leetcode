import assert from "node:assert/strict";
import { test } from "node:test";
import * as p from "../src/pattern.js";

const DAY = "2026-12-30";
const step = (state) => p.advance(state, p.upNext(state), DAY);

test("the rotation visits every category, then comes back with new problems", () => {
  let state = p.newState();
  const rounds = [[], []];
  for (const round of rounds) {
    for (const _ of p.NAMES) {
      const { topic } = p.upNext(state);
      round.push({ topic, slugs: p.problemsFor(state, topic).map((x) => x.slug) });
      state = step(state);
    }
  }
  for (const round of rounds) assert.deepEqual(round.map((r) => r.topic), p.NAMES);
  rounds[0].forEach((first, i) => first.slugs.forEach((slug, j) => assert.notEqual(slug, rounds[1][i].slugs[j])));
});

test("requests go first, oldest first, and the rotation resumes where it was", () => {
  let state = step(p.newState());
  state = p.addRequest(state, "1", "Graphs").state;
  state = p.addRequest(state, "2", "Tries").state;
  const order = [];
  for (let i = 0; i < 4; i++) {
    order.push(p.upNext(state).topic);
    state = step(state);
  }
  assert.deepEqual(order, ["Graphs", "Tries", "Two Pointers", "Sliding Window"]);
  assert.deepEqual(state.queue, []);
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
  assert.deepEqual(p.advance(during, posting, DAY).queue, [{ user: "2", topic: "Tries" }]);
});

test("categories that no longer exist are skipped", () => {
  const state = { ...p.newState(), next: "Gone", queue: [{ user: "1", topic: "Gone too" }] };
  assert.deepEqual(p.upNext(state), { request: null, topic: p.NAMES[0] });
  assert.deepEqual(step(state).queue, []);
});

test("the message", () => {
  const m = p.toMessage(p.newState());
  assert.ok(m.content.startsWith("## Pattern of the Day: Arrays & Hashing\n**Spot it when** "));
  assert.deepEqual(m.embeds.map((e) => e.title), ["🟢 Easy: 1. Two Sum", "🟡 Medium: 49. Group Anagrams", "🔴 Hard: 41. First Missing Positive"]);
  assert.equal(m.embeds[0].url, "https://leetcode.com/problems/two-sum/");
  assert.deepEqual(m.allowed_mentions, { parse: [], roles: [] });
  const asked = p.toMessage({ ...p.newState(), role: "7", queue: [{ user: "5", topic: "Tries" }] });
  assert.match(asked.content, /Tries\n<@&7>\nRequested by <@5>\n/);
  assert.deepEqual(asked.allowed_mentions, { parse: [], roles: ["7"] });
});

test("every message fits and encourages all three", () => {
  for (const topic of p.NAMES) {
    for (let n = 0; n < p.CHEERS.length; n++) {
      const { content } = p.toMessage({ ...p.newState(), turns: { x: n }, queue: [{ user: "1", topic }] });
      assert.ok(content.length <= 2000);
      assert.match(content, /all three/i);
    }
  }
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
