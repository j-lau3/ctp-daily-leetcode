import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { LESSONS } from "../src/lessons.js";
import { NAMES } from "../src/pattern.js";

test("every category has a lesson", () => {
  assert.deepEqual(Object.keys(LESSONS).sort(), [...NAMES].sort());
});

test("the lessons' code gives the results it says", () => {
  for (const [topic, { code }] of Object.entries(LESSONS)) {
    const checks = [...code.matchAll(/^# (.+) -> (.+)$/gm)];
    assert.ok(checks.length, `${topic} has no example call`);
    const script = [code, ...checks.map(([, call, result]) => `assert ${call} == ${result}, ${call}`)].join("\n");
    const { status, stderr } = spawnSync("python3", ["-I", "-c", script], { encoding: "utf8" });
    assert.equal(status, 0, `${topic}: ${stderr}`);
  }
});
