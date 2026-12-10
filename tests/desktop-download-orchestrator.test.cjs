"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { DownloadEngineOrchestrator, ENGINE_ORDER } = require("../desktop/download-engine-orchestrator.cjs");

function fakeAdapter(id, { fail = false } = {}) {
  const calls = [];
  return {
    id,
    calls,
    isAvailable: () => true,
    supports: task => task.magnet.startsWith("magnet:?"),
    async start(task) {
      calls.push(["start", task.id]);
      if (fail) throw new Error(id + " unavailable for this task");
      return { taskId: task.id };
    },
    async pause(handle) { calls.push(["pause", handle.taskId]); },
    async resume(handle) { calls.push(["resume", handle.taskId]); },
    async cancel(handle) { calls.push(["cancel", handle.taskId]); },
    async getStatus(handle) { return { progress: 0.5, taskId: handle.taskId }; }
  };
}

const task = { id: "task-1", magnet: "magnet:?xt=urn:btih:0123456789012345678901234567890123456789" };

test("orchestrator uses planned engine order and controlled start fallback", async () => {
  const libtorrent = fakeAdapter("libtorrent", { fail: true });
  const aria2 = fakeAdapter("aria2");
  const webtorrent = fakeAdapter("webtorrent");
  const events = [];
  const orchestrator = new DownloadEngineOrchestrator({
    adapters: [webtorrent, aria2, libtorrent],
    onEvent: event => events.push(event)
  });
  const started = await orchestrator.start(task);
  assert.equal(started.engine, "aria2");
  assert.deepEqual(started.attempts.map(item => item.engine), ["libtorrent", "aria2"]);
  assert.equal(libtorrent.calls.length, 1);
  assert.equal(aria2.calls.length, 1);
  assert.equal(webtorrent.calls.length, 0);
  assert.ok(events.some(event => event.type === "engine-failed" && event.engine === "libtorrent"));
});

test("orchestrator controls pause, resume, status and cancel through the owning adapter", async () => {
  const adapter = fakeAdapter("aria2");
  const orchestrator = new DownloadEngineOrchestrator({ adapters: [adapter], preferredEngine: "aria2" });
  await orchestrator.start(task);
  await orchestrator.pause(task.id);
  await orchestrator.resume(task.id);
  assert.deepEqual(await orchestrator.getStatus(task.id), {
    taskId: task.id, engine: "aria2", status: "active", progress: 0.5, taskId: task.id
  });
  assert.equal(await orchestrator.cancel(task.id), true);
  assert.equal(await orchestrator.getStatus(task.id), null);
  assert.deepEqual(adapter.calls.map(call => call[0]), ["start", "pause", "resume", "cancel"]);
});

test("orchestrator rejects invalid tasks and does not retry when fallback is disabled", async () => {
  const first = fakeAdapter("libtorrent", { fail: true });
  const second = fakeAdapter("aria2");
  const orchestrator = new DownloadEngineOrchestrator({ adapters: [first, second] });
  await assert.rejects(orchestrator.start({ id: "bad", magnet: "https://example.com/file" }), /valid magnet/);
  await assert.rejects(orchestrator.start(task, { allowFallback: false }), /All compatible/);
  assert.equal(second.calls.length, 0);
  assert.deepEqual(ENGINE_ORDER, ["libtorrent", "aria2", "webtorrent"]);
});
