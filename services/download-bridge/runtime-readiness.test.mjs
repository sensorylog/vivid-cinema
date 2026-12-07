import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { inspectRuntimeReadiness } from "./runtime-readiness.mjs";

test("reports ready only when PostgreSQL, Gopeed and persistent storage are reachable", async () => {
  const storageRoot = await mkdtemp(path.join(os.tmpdir(), "vivid-download-ready-"));
  try {
    const result = await inspectRuntimeReadiness({
      db: { query: async () => ({ rows: [{ ok: 1 }] }) },
      gopeed: { listTasks: async () => [] },
      storageRoot
    });
    assert.deepEqual(result, {
      ok: true,
      checks: { database: true, gopeed: true, storage: true }
    });
  } finally {
    await rm(storageRoot, { recursive: true, force: true });
  }
});

test("reports degraded dependencies without exposing internal error details", async () => {
  const result = await inspectRuntimeReadiness({
    db: { query: async () => { throw new Error("database secret"); } },
    gopeed: { listTasks: async () => { throw new Error("Gopeed token"); } },
    storageRoot: path.join(os.tmpdir(), "vivid-download-missing-storage-" + Date.now())
  });
  assert.deepEqual(result, {
    ok: false,
    checks: { database: false, gopeed: false, storage: false }
  });
});
