import assert from "node:assert/strict";
import test from "node:test";
import { parseByteRange } from "./http-range.mjs";

test("parses closed, open-ended and suffix byte ranges", () => {
  assert.deepEqual(parseByteRange("bytes=0-9", 100), { start: 0, end: 9 });
  assert.deepEqual(parseByteRange("bytes=10-", 100), { start: 10, end: 99 });
  assert.deepEqual(parseByteRange("bytes=-10", 100), { start: 90, end: 99 });
  assert.deepEqual(parseByteRange("bytes=90-200", 100), { start: 90, end: 99 });
});

test("returns null when no range is requested", () => {
  assert.equal(parseByteRange(undefined, 100), null);
});

test("rejects malformed, multiple and unsatisfiable ranges", () => {
  assert.equal(parseByteRange("items=0-9", 100), false);
  assert.equal(parseByteRange("bytes=0-1,4-5", 100), false);
  assert.equal(parseByteRange("bytes=100-", 100), false);
  assert.equal(parseByteRange("bytes=-0", 100), false);
  assert.equal(parseByteRange("bytes=9-2", 100), false);
  assert.equal(parseByteRange("bytes=0-9", 0), false);
});
