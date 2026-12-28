import test from "node:test";
import assert from "node:assert/strict";
import { pickBalanced } from "./source-balance.mjs";

const build = (source, times) => times.map(pubTime => ({ source, pubTime }));
const sortNewest = list => list.sort((a, b) => b.pubTime - a.pubTime);
const countOf = (list, source) => list.filter(a => a.source === source).length;

test("caps a dominant source and keeps newest first", () => {
  const picked = pickBalanced(sortNewest([...build("A", [9, 8, 7, 6]), ...build("B", [3, 2, 1])]), 4, 2);
  assert.deepEqual(picked.map(a => a.pubTime), [9, 8, 3, 2]);
});

test("exceeds the cap only to reach the target count", () => {
  const picked = pickBalanced(sortNewest([...build("A", [9, 8, 7, 6]), ...build("B", [3])]), 4, 2);
  assert.equal(picked.length, 4);
  assert.equal(countOf(picked, "A"), 3);
  assert.deepEqual(picked.map(a => a.pubTime), [9, 8, 7, 3]);
});

test("handles empty and short lists", () => {
  assert.deepEqual(pickBalanced([], 50, 20), []);
  assert.equal(pickBalanced(build("A", [2, 1]), 50, 20).length, 2);
});
