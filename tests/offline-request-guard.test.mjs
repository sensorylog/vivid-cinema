import test from "node:test";
import assert from "node:assert/strict";
import { createRequestGuard } from "../scripts/downloads/request-guard.js";

test("request guard only accepts the newest asynchronous result", () => {
  const guard = createRequestGuard();
  const older = guard.begin();
  const newer = guard.begin();
  assert.equal(guard.isCurrent(older), false);
  assert.equal(guard.isCurrent(newer), true);
});

test("request guard invalidates pending work during profile changes", () => {
  const guard = createRequestGuard();
  const pending = guard.begin();
  guard.invalidate();
  assert.equal(guard.isCurrent(pending), false);
  const current = guard.begin();
  assert.equal(guard.isCurrent(current), true);
});
