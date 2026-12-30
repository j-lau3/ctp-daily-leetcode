// Checks every entry of problems.json against LeetCode: it exists, is free, and has the
// listed number, title and difficulty and at least one of its category's tags.
import patterns from "../problems.json" with { type: "json" };

const query = "query($s: String!) { question(titleSlug: $s) { questionFrontendId title difficulty isPaidOnly topicTags { slug } } }";

async function errorsFor({ pattern, level, problem }) {
  const response = await fetch("https://leetcode.com/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (compatible; ctp-daily-leetcode)" },
    body: JSON.stringify({ query, variables: { s: problem.slug } }),
  });
  if (!response.ok) throw new Error(`LeetCode ${response.status} for ${problem.slug}`);
  const q = (await response.json()).data.question;
  if (!q) return ["not on LeetCode"];
  return [
    (q.questionFrontendId !== String(problem.id) || q.title !== problem.title) && `is ${q.questionFrontendId}. ${q.title}`,
    q.difficulty !== level && `is ${q.difficulty}, listed as ${level}`,
    q.isPaidOnly && "is premium only",
    !q.topicTags.some((t) => pattern.tags.includes(t.slug)) && `has none of the tags ${pattern.tags}`,
  ].filter(Boolean).map((error) => `${pattern.name}: ${problem.slug} ${error}`);
}

const entries = patterns.flatMap((pattern) =>
  pattern.weeks.flatMap((week) => ["Easy", "Medium", "Hard"].map((level) => ({ pattern, level, problem: week[level] }))));
const errors = [];
const todo = [...new Map(entries.map((e) => [e.problem.slug, e])).values()]; // an easy one can open two weeks
const count = todo.length;
await Promise.all(Array.from({ length: 6 }, async () => {
  while (todo.length) errors.push(...(await errorsFor(todo.pop())));
}));
console.log(errors.join("\n") || `all ${count} problems are fine`);
process.exitCode = errors.length ? 1 : 0;
