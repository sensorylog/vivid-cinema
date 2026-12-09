"use strict";

const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(error => error ? reject(error) : resolve(address.port));
    });
  });
}

class Aria2Adapter {
  constructor({ resourcesPath = process.resourcesPath || process.cwd(), userDataPath, spawnProcess = spawn, fetchImpl = global.fetch, existsSync = fs.existsSync, platform = process.platform } = {}) {
    this.id = "aria2";
    this.resourcesPath = resourcesPath;
    this.userDataPath = userDataPath || path.join(process.cwd(), "vivid-downloads");
    this.spawnProcess = spawnProcess;
    this.fetchImpl = fetchImpl;
    this.existsSync = existsSync;
    this.platform = platform;
    this.binaryPath = path.join(resourcesPath, "download-engines", "aria2", "aria2c.exe");
    this.daemon = null;
    this.port = null;
    this.secret = null;
    this.ready = null;
    this.handles = new Set();
  }

  isAvailable() {
    return this.platform === "win32" && this.existsSync(this.binaryPath);
  }

  supports(task) {
    return typeof task?.magnet === "string" && task.magnet.startsWith("magnet:?");
  }

  async ensureDaemon() {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      if (!this.isAvailable()) throw new Error("The bundled aria2 engine is not installed.");
      this.port = await findFreePort();
      this.secret = crypto.randomBytes(24).toString("hex");
      fs.mkdirSync(this.userDataPath, { recursive: true });
      const args = [
        "--enable-rpc=true", "--rpc-listen-all=false", "--rpc-listen-port=" + this.port,
        "--rpc-secret=" + this.secret, "--rpc-allow-origin-all=false",
        "--continue=true", "--always-resume=true", "--bt-check-integrity=true",
        "--auto-file-renaming=false", "--summary-interval=0", "--console-log-level=warn", "--seed-time=0",
        "--file-allocation=none", "--allow-overwrite=false",
        "--dir=" + this.userDataPath
      ];
      this.daemonError = null;
      this.daemonExit = null;
      this.daemonStderr = "";
      this.daemon = this.spawnProcess(this.binaryPath, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
      this.daemon.stderr?.on("data", chunk => {
        this.daemonStderr = (this.daemonStderr + chunk.toString()).slice(-4000);
      });
      this.daemon.once?.("error", error => { this.daemonError = error; });
      this.daemon.once?.("exit", (code, signal) => {
        this.daemonExit = { code, signal };
        this.daemon = null;
        this.ready = null;
      });
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        try {
          await this.rpc("aria2.getVersion", []);
          return;
        } catch (error) {
          if (this.daemonError) throw new Error("Could not start aria2: " + this.daemonError.message);
          if (this.daemonExit) {
            const detail = this.daemonStderr.trim();
            throw new Error("aria2 exited before RPC was ready (code " + this.daemonExit.code +
              (this.daemonExit.signal ? ", signal " + this.daemonExit.signal : "") + ")." +
              (detail ? " aria2 output: " + detail : ""));
          }
          await new Promise(resolve => setTimeout(resolve, 150));
        }
      }
      const detail = this.daemonStderr.trim();
      throw new Error("aria2 RPC did not become ready within 10 seconds." +
        (detail ? " aria2 output: " + detail : ""));
    })().catch(error => {
      this.ready = null;
      throw error;
    });
    return this.ready;
  }

  async rpc(method, params) {
    if (!this.port || !this.secret) throw new Error("aria2 RPC is not initialized.");
    const response = await this.fetchImpl("http://127.0.0.1:" + this.port + "/jsonrpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: crypto.randomUUID(), method, params: ["token:" + this.secret, ...params] })
    });
    if (!response.ok) throw new Error("aria2 RPC HTTP " + response.status);
    const body = await response.json();
    if (body.error) throw new Error(body.error.message || "aria2 RPC failed");
    return body.result;
  }

  async start(task, callbacks = {}) {
    await this.ensureDaemon();
    const options = {
      dir: path.resolve(task.downloadPath || this.userDataPath),
      "continue": "true",
      "allow-overwrite": "false",
      "auto-file-renaming": "false",
      "seed-time": "0"
    };
    if (Array.isArray(task.selectedFiles) && task.selectedFiles.length) {
      options["select-file"] = task.selectedFiles.map(value => Number(value)).filter(value => Number.isInteger(value) && value >= 0).map(value => value + 1).join(",");
    }
    const gid = await this.rpc("aria2.addUri", [[task.magnet], options]);
    const handle = { gid, timer: null, stopped: false, selectionApplied: false, task };
    this.handles.add(handle);
    handle.timer = setInterval(async () => {
      if (handle.stopped) return;
      try {
        const status = await this.getStatus(handle);
        if (!handle.selectionApplied && Array.isArray(status.files) && status.files.length) {
          const extra = /(?:^|[ ._-])(?:sample|trailer|preview|featurette|bonus|behind[ ._-]*the[ ._-]*scenes)(?:[ ._-]|$)/i;
          const videos = status.files.filter(file => /\.(mp4|m4v|mkv|avi|mov|webm|ogv|mpg|mpeg|wmv|flv|ts|m2ts|3gp)$/i.test(file.path || ""));
          let selected = videos.filter(file => !extra.test(file.path || ""));
          if (!selected.length) selected = videos;
          if (task.media?.media_type === "tv") {
            const season = String(task.media.season).padStart(2, "0");
            const episode = String(task.media.episode).padStart(2, "0");
            const patterns = [
              new RegExp("\\bs" + season + "e" + episode + "\\b", "i"),
              new RegExp("\\b" + Number(season) + "x" + episode + "\\b", "i"),
              new RegExp("\\b(?:episode|ep)[ ._-]*" + episode + "\\b", "i")
            ];
            const exact = selected.filter(file => patterns.some(pattern => pattern.test(file.path || "")));
            if (exact.length) selected = exact;
          }
          const indexes = selected.map((file, index) => Number(file.index) || (status.files.indexOf(file) + 1)).filter(value => value > 0);
          if (indexes.length && indexes.length < status.files.length) {
            await this.rpc("aria2.changeOption", [gid, { "select-file": indexes.join(",") }]);
          }
          handle.selectionApplied = true;
        }
        callbacks.onProgress?.(status);
        // aria2 reports "active" while it may still be checking existing
        // torrent pieces. Keep Vivid's saved progress until verified bytes
        // appear; a zero-progress task can still be waiting on peers.
        const state = task.needsRescan &&
          ["active", "waiting"].includes(status.status) && Number(status.progress) <= 0
          ? "verifying" : status.status;
        callbacks.onState?.(state);
        if (["complete", "error", "removed"].includes(status.status)) this.stopPolling(handle);
      } catch (error) {
        callbacks.onState?.("engine-error");
        callbacks.onProgress?.({ error: error.message });
      }
    }, 1500);
    handle.timer.unref?.();
    return handle;
  }

  stopPolling(handle) {
    if (!handle) return;
    handle.stopped = true;
    this.handles.delete(handle);
    if (handle.timer) clearInterval(handle.timer);
    handle.timer = null;
  }

  async getStatus(handle) {
    const row = await this.rpc("aria2.tellStatus", [handle.gid, [
      "status", "totalLength", "completedLength", "downloadSpeed", "uploadSpeed",
      "connections", "numSeeders", "files", "errorMessage"
    ]]);
    const total = Number(row.totalLength) || 0;
    const completed = Number(row.completedLength) || 0;
    return {
      status: row.status,
      totalBytes: total,
      downloadedBytes: completed,
      progress: total ? completed / total : 0,
      downloadSpeed: Number(row.downloadSpeed) || 0,
      uploadSpeed: Number(row.uploadSpeed) || 0,
      peers: Number(row.connections) || 0,
      seeds: Number(row.numSeeders) || 0,
      files: row.files || [],
      error: row.errorMessage || null
    };
  }

  async pause(handle) {
    await this.rpc("aria2.pause", [handle.gid]);
  }

  async resume(handle) {
    await this.rpc("aria2.unpause", [handle.gid]);
  }

  async cancel(handle) {
    this.stopPolling(handle);
    try { await this.rpc("aria2.forceRemove", [handle.gid]); } catch {}
    return true;
  }

  async close() {
    for (const handle of [...this.handles]) this.stopPolling(handle);
    const daemon = this.daemon;
    if (!daemon) return;
    try {
      await this.rpc("aria2.shutdown", []);
    } catch {
      daemon.kill?.();
    }
    this.daemon = null;
    this.ready = null;
  }
}

module.exports = { Aria2Adapter };
