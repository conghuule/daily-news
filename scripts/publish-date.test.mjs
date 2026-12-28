import test from "node:test";
import assert from "node:assert/strict";
import { parsePublishTime } from "./publish-date.mjs";

const NOW = Date.parse("2026-12-28T10:00:00Z");
const toIso = raw => new Date(parsePublishTime(raw, NOW)).toISOString();

test("treats dates without a time zone as Vietnam time", () => {
  assert.equal(toIso("12/28/2026 2:45:00 PM"), "2026-12-28T07:45:00.000Z");
});

test("respects explicit time zones", () => {
  assert.equal(toIso("Mon, 28 Dec 2026 15:20:13 +0700"), "2026-12-28T08:20:13.000Z");
  assert.equal(toIso("Mon, 28 Dec 26 16:46:00 +0700"), "2026-12-28T09:46:00.000Z");
  assert.equal(toIso("Mon, 28 Dec 2026 08:29:23 GMT"), "2026-12-28T08:29:23.000Z");
  assert.equal(toIso("2026-12-22T17:47:27-05:00"), "2026-12-22T22:47:27.000Z");
  assert.equal(toIso("2026-12-27T20:31:00Z"), "2026-12-27T20:31:00.000Z");
});

test("falls back to now for missing, invalid or future dates", () => {
  for (const raw of [undefined, "", "hôm qua", "2027-01-01T00:00:00Z"]) assert.equal(parsePublishTime(raw, NOW), NOW);
});
