"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { Aria2Adapter } = require("../desktop/aria2-download-adapter.cjs");
const { LibtorrentAdapter } = require("../desktop/libtorrent-download-adapter.cjs");
const { WebTorrentAdapter } = require("../desktop/webtorrent-download-adapter.cjs");
const { parseByteSize } = require("../desktop/download-engine.cjs");

const magnet = "magnet:?xt=urn:btih:0123456789012345678901234567890123456789";

test("download size parser converts provider sizes to bytes without guessing unknown formats", () => {
  assert.equal(parseByteSize("1.5 GB"), 1500000000);
  assert.equal(parseByteSize("700 MiB"), 700 * 1024 * 1024);
  assert.equal(parseByteSize("900"), 900);
  assert.equal(parseByteSize("size unknown"), 0);
  assert.equal(parseByteSize(""), 0);
});

test("aria2 adapter starts private RPC, maps file indexes, reports status and controls task", async () => {
  const calls = [];
  const child = new EventEmitter();
  child.exitCode = null;
  const adapter = new Aria2Adapter({
    resourcesPath: "C:/Vivid/resources",
    userDataPath: process.cwd(),
    platform: "win32",
    existsSync: () => true,
    spawnProcess: (binary, args, options) => {
      calls.push({ binary, args, options });
      return child;
    },
    fetchImpl: async (_url, options) => {
      const request = JSON.parse(options.body);
      const method = request.method;
      const params = request.params.slice(1);
      let result = {};
      if (method === "aria2.getVersion") result = { version: "1.37.0" };
      if (method === "aria2.addUri") {
        assert.deepEqual(params[1]["select-file"], "1,3");
        result = "gid-123";
      }
      if (method === "aria2.tellStatus") result = {
        status: "active", totalLength: "1000", completedLength: "400",
        downloadSpeed: "250", uploadSpeed: "0", connections: "8",
        numSeeders: "5", files: [{ path: "movie.mkv" }]
      };
      if (method === "aria2.pause" || method === "aria2.unpause" || method === "aria2.forceRemove" || method === "aria2.shutdown") result = "OK";
      return { ok: true, json: async () => ({ jsonrpc: "2.0", id: request.id, result }) };
    }
  });

  const started = await adapter.start({
    id: "aria-task", magnet, downloadPath: process.cwd(),
    selectedFiles: [0, 2], needsRescan: true
  });
  assert.equal(started.gid, "gid-123");
  assert.match(calls[0].args.join(" "), /--rpc-listen-all=false/);
  assert.match(calls[0].args.join(" "), /--rpc-secret=/);
  assert.equal(calls[0].args.includes("--bt-check-integrity=true"), false);
  assert.equal(calls[0].args.includes("--check-integrity=true"), false);
  const status = await adapter.getStatus(started);
  assert.equal(status.progress, 0.4);
  assert.equal(status.downloadSpeed, 250);
  assert.equal(status.files[0].path, "movie.mkv");
  await adapter.pause(started);
  await adapter.resume(started);
  await adapter.cancel(started);
  assert.equal(started.stopped, true);
  await adapter.close();
});

test("aria2 adapter refuses to start outside Windows or without its packaged binary", () => {
  const adapter = new Aria2Adapter({ platform: "linux", existsSync: () => true });
  assert.equal(adapter.isAvailable(), false);
  assert.equal(adapter.supports({ magnet }), true);
  assert.equal(adapter.supports({ magnet: "https://example.com/file" }), false);
});

test("libtorrent adapter uses the isolated worker protocol for task lifecycle", async () => {
  let child;
  const adapter = new LibtorrentAdapter({
    resourcesPath: "C:/Vivid/resources",
    spawnProcess: () => {
      child = new EventEmitter();
      child.killed = false;
      child.stdin = {
        write(line, callback) {
          const request = JSON.parse(line);
          const result = request.method === "status"
            ? { status: 3, progress: 0.75, downloadedBytes: 750, totalBytes: 1000 }
            : { taskId: request.params.taskId || "worker-task" };
          if (request.method === "start") {
            child.stdout.write(JSON.stringify({ event: "diagnostic", taskId: request.params.taskId, message: "early tracker alert" }) + "\n");
          }
          setImmediate(() => child.stdout.write(JSON.stringify({ id: request.id, ok: true, result }) + "\n"));
          callback?.();
        }
      };
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => { child.killed = true; child.emit("exit", 0); };
      return child;
    }
  });
  adapter.isAvailable = () => true;
  const events = [];
  const task = { id: "worker-task", magnet, downloadPath: "C:/Vivid/data/worker" };
  const handle = await adapter.start(task, {
    onProgress: value => events.push(value),
    onState: value => events.push(value)
  });
  assert.equal(handle.taskId, "worker-task");
  assert.ok(adapter.diagnostics.get("worker-task").includes("early tracker alert"), "startup tracker alerts must not be lost");
  child.stdout.write(JSON.stringify({ event: "progress", taskId: "worker-task", data: { progress: 0.2 } }) + "\n");
  child.stdout.write(JSON.stringify({ event: "state", taskId: "worker-task", state: "downloading" }) + "\n");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.length, 2);
  await adapter.pause(handle);
  await adapter.resume(handle);
  const status = await adapter.getStatus(handle);
  assert.equal(status.progress, 0.75);
  await adapter.cancel(handle);
  await adapter.close();
  assert.equal(events.includes("engine-error"), false, "intentional worker shutdown must not be reported as a crash");
});

function fakeTorrent(names) {
  const torrent = new EventEmitter();
  torrent.files = names.map(name => ({
    name, selected: null,
    select() { this.selected = true; },
    deselect() { this.selected = false; }
  }));
  torrent.progress = 0.25;
  torrent.length = 400;
  torrent.downloaded = 100;
  torrent.downloadSpeed = 50;
  torrent.uploadSpeed = 0;
  torrent.numPeers = 3;
  torrent.destroy = (options, callback) => callback?.();
  return torrent;
}

test("WebTorrent adapter selects the requested episode and excludes sample extras", async () => {
  const torrents = [];
  const client = {
    destroyed: false,
    add() {
      const torrent = fakeTorrent([
        "Series.S02E03.1080p.mkv",
        "Series.S02E04.1080p.mkv",
        "Sample.mkv",
        "poster.jpg"
      ]);
      torrents.push(torrent);
      setImmediate(() => torrent.emit("metadata"));
      return torrent;
    }
  };
  const adapter = new WebTorrentAdapter({ client });
  const handle = await adapter.start({
    id: "web-task", magnet,
    media: { media_type: "tv", season: 2, episode: 3 }
  });
  assert.deepEqual(torrents[0].files.map(file => file.selected), [true, false, false, false]);
  const status = await adapter.getStatus(handle);
  assert.equal(status.progress, 0.25);
  await adapter.pause(handle);
  assert.equal(handle.paused, true);
  await adapter.cancel(handle);
  assert.equal(adapter.handles.has("web-task"), false);
});
