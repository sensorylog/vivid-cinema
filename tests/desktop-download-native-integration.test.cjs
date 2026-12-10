"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DesktopDownloadEngine } = require("../desktop/download-engine.cjs");

function makeEngine(root) {
  const app = {
    getPath(name) {
      return name === "downloads" ? path.join(root, "downloads") : path.join(root, "user-data");
    }
  };
  const BrowserWindow = { getAllWindows: () => [] };
  return new DesktopDownloadEngine({
    app, BrowserWindow, dialog: {}, shell: {}, deferTorrentClient: true,
    ownerId: "native-test-owner", legacyStorage: false
  });
}

test("native completion rejects a tiny file even when the engine reports all bytes received", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vivid-native-complete-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const engine = makeEngine(root);
  await engine.ready;
  const taskPath = path.join(engine.downloadPath, "native-task");
  fs.mkdirSync(taskPath, { recursive: true });
  fs.writeFileSync(path.join(taskPath, "Film.2026.1080p.mkv"), Buffer.from("not-a-movie"));
  let finished = null;
  engine.ensureNativeOrchestrator = () => ({ finish: async id => { finished = id; } });
  const job = {
    id: "native-task", title: "Film", engineId: "aria2", downloadPath: taskPath,
    media: { media_type: "movie" }, status: "verifying", progress: 100,
    downloaded: 1024 * 1024, total: 1024 * 1024, expectedSizeBytes: 1024 * 1024
  };
  engine.jobs.set(job.id, job);
  const sent = [];
  engine.send = (channel, payload) => sent.push({ channel, payload });
  await engine.finalizeNativeJob(job);
  assert.equal(job.status, "failed");
  assert.match(job.error, /smaller than the size advertised/i);
  assert.equal(finished, null);
  assert.equal(sent.at(-1).channel, "vivid-download-error");
});

test("native completion accepts a verified video whose size is consistent with the selected release", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vivid-native-valid-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const engine = makeEngine(root);
  await engine.ready;
  const taskPath = path.join(engine.downloadPath, "valid-task");
  fs.mkdirSync(taskPath, { recursive: true });
  const payload = Buffer.alloc(1024 * 1024);
  fs.writeFileSync(path.join(taskPath, "Film.2026.1080p.mkv"), payload);
  fs.writeFileSync(path.join(taskPath, "Film.Sample.mkv"), Buffer.from("sample-video"));
  let finished = null;
  engine.ensureNativeOrchestrator = () => ({ finish: async id => { finished = id; } });
  const job = {
    id: "valid-task", title: "Film", engineId: "aria2", downloadPath: taskPath,
    media: { media_type: "movie" }, status: "verifying", progress: 100,
    downloaded: payload.length, total: payload.length, expectedSizeBytes: payload.length
  };
  engine.jobs.set(job.id, job);
  const sent = [];
  engine.send = (channel, value) => sent.push({ channel, value });
  await engine.finalizeNativeJob(job);
  assert.equal(job.status, "completed");
  assert.equal(job.files.length, 1);
  assert.equal(job.files[0].size, payload.length);
  assert.equal(path.basename(job.filePath), "Film.2026.1080p.mkv");
  assert.equal(finished, "valid-task");
  assert.equal(sent.at(-1).channel, "vivid-download-complete");
});

test("native completion event is rejected when byte counters show a partial transfer", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vivid-native-incomplete-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const engine = makeEngine(root);
  await engine.ready;
  const job = {
    id: "partial-task", title: "Film", engineId: "aria2", status: "downloading",
    progress: 0, downloaded: 0, total: 0, nativeStats: {}
  };
  engine.jobs.set(job.id, job);
  const sent = [];
  engine.send = (channel, payload) => sent.push({ channel, payload });
  engine.persist = async () => {};
  engine.ensureNativeOrchestrator = () => ({
    getStatus: async () => ({ progress: 0.02, downloadedBytes: 2048, totalBytes: 100000 })
  });
  engine.handleNativeEngineEvent({ type: "state", taskId: job.id, state: "complete" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(job.status, "failed");
  assert.match(job.error, /before the full file size was received/i);
  assert.equal(sent.at(-1).channel, "vivid-download-error");
});

test("native recovery keeps saved progress until hash verification completes", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vivid-native-recheck-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const engine = makeEngine(root);
  await engine.ready;
  const job = {
    id: "recheck-task", title: "Film", engineId: "libtorrent",
    status: "verifying", progress: 62.5, downloaded: 625, total: 1000,
    needsRescan: true, nativeStats: { peers: 2 }
  };
  engine.jobs.set(job.id, job);
  engine.send = () => {};
  engine.handleNativeEngineEvent({
    type: "progress", taskId: job.id,
    progress: { progress: 0.25, downloadedBytes: 250, totalBytes: 1000, peers: 2 }
  });
  assert.equal(job.progress, 62.5, "unverified hash-check progress must not replace saved progress");
  engine.handleNativeEngineEvent({ type: "state", taskId: job.id, state: "verifying" });
  assert.equal(job.status, "verifying");
  assert.equal(job.needsRescan, true);
  assert.equal(job.progress, 62.5);
  engine.handleNativeEngineEvent({ type: "state", taskId: job.id, state: "downloading" });
  assert.equal(job.status, "downloading");
  assert.equal(job.needsRescan, false);
  assert.equal(job.progress, 62.5);
  assert.equal(job.phase, "Receiving data");
});

test("native adapter selection persists engine identity and task ownership", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vivid-native-start-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const engine = makeEngine(root);
  await engine.ready;
  const record = { adapter: { id: "libtorrent" }, handle: { workerTask: "native-start" }, status: "active" };
  const orchestrator = {
    tasks: new Map(),
    async start(task, options) {
      assert.equal(task.id, "native-start");
      assert.equal(options.engine, "auto");
      this.tasks.set(task.id, record);
      return { engine: "libtorrent", handle: record.handle };
    },
    async resume() {},
    async getStatus() { return null; }
  };
  engine.ensureNativeOrchestrator = () => orchestrator;
  engine.persist = async () => {};
  engine.send = () => {};
  const job = {
    id: "native-start", magnet: "magnet:?xt=urn:btih:0123456789012345678901234567890123456789",
    media: { media_type: "movie" }, downloadPath: path.join(engine.downloadPath, "native-start"),
    status: "queued", engineId: "auto"
  };
  engine.jobs.set(job.id, job);
  assert.equal(await engine.attachNativeEngine(job), true);
  assert.equal(job.engineId, "libtorrent");
  assert.equal(job.status, "downloading");
  assert.equal(job.engineHandle.workerTask, "native-start");
});

test("native download pause, resume and cancel use the owning adapter", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vivid-native-controls-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const engine = makeEngine(root);
  await engine.ready;
  const taskPath = path.join(engine.downloadPath, "control-task");
  fs.mkdirSync(taskPath, { recursive: true });
  const record = { adapter: { id: "aria2" }, handle: { gid: "test-gid" }, status: "active" };
  const calls = [];
  const orchestrator = {
    tasks: new Map([["control-task", record]]),
    availableAdapters: () => [{ id: "aria2" }],
    async getStatus() { return { progress: 0.4, downloadedBytes: 400, totalBytes: 1000 }; },
    async pause() { calls.push("pause"); record.status = "paused"; },
    async resume() { calls.push("resume"); record.status = "active"; },
    async cancel() { calls.push("cancel"); this.tasks.delete("control-task"); return true; }
  };
  engine.ensureNativeOrchestrator = () => orchestrator;
  engine.persist = async () => {};
  engine.send = () => {};
  const job = {
    id: "control-task", title: "Film", engineId: "aria2", engineHandle: record.handle,
    magnet: "magnet:?xt=urn:btih:0123456789012345678901234567890123456789",
    media: { media_type: "movie" }, downloadPath: taskPath,
    status: "downloading", progress: 0
  };
  engine.jobs.set(job.id, job);
  assert.equal(await engine.control(job.id, "pause"), true);
  assert.equal(job.status, "paused");
  assert.equal(job.progress, 40);
  assert.equal(await engine.control(job.id, "resume"), true);
  assert.equal(job.status, "downloading");
  assert.equal(await engine.control(job.id, "cancel"), true);
  assert.equal(engine.jobs.has(job.id), false);
  assert.deepEqual(calls, ["pause", "resume", "cancel"]);
});
