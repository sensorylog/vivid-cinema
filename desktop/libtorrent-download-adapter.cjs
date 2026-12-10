"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const readline = require("node:readline");

class LibtorrentAdapter {
  constructor({ resourcesPath = process.resourcesPath || process.cwd(), spawnProcess = spawn, listenInterfaces = null } = {}) {
    this.id = "libtorrent";
    this.workerPath = path.join(resourcesPath, "download-engines", "libtorrent", "vivid-libtorrent-worker.exe");
    this.spawnProcess = spawnProcess;
    this.listenInterfaces = typeof listenInterfaces === "string" && listenInterfaces.trim() ? listenInterfaces.trim() : null;
    this.worker = null;
    this.reader = null;
    this.pending = new Map();
    this.tasks = new Map();
    this.diagnostics = new Map();
    this.sequence = 0;
  }

  isAvailable() {
    return process.platform === "win32" && fs.existsSync(this.workerPath);
  }

  supports(task) {
    return typeof task?.magnet === "string" && task.magnet.startsWith("magnet:?");
  }

  ensureWorker() {
    if (this.worker && !this.worker.killed) return;
    if (!this.isAvailable()) throw new Error("The bundled libtorrent worker is not installed.");
    const spawnOptions = { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] };
    // Tests can constrain the native worker to loopback when using a loopback-only
    // tracker. Production keeps libtorrent listening on all available interfaces.
    if (this.listenInterfaces) {
      spawnOptions.env = { ...process.env, VIVID_LIBTORRENT_LISTEN_INTERFACES: this.listenInterfaces };
    }
    const child = this.spawnProcess(this.workerPath, ["--stdio-json"], spawnOptions);
    this.worker = child;
    child.once("error", error => {
      if (this.worker === child) {
        this.worker = null;
        this.reader?.close();
        this.reader = null;
      }
      for (const [id, pending] of this.pending) {
        pending.reject(error);
        this.pending.delete(id);
      }
      for (const [taskId, callbacks] of this.tasks) {
        callbacks.onState?.("engine-error");
        this.tasks.delete(taskId);
      }
    });
    this.reader = readline.createInterface({ input: child.stdout });
    this.reader.on("line", line => this.handleLine(line));
    child.once("exit", code => {
      if (this.worker !== child) return;
      this.worker = null;
      this.reader?.close();
      this.reader = null;
      for (const [id, pending] of this.pending) {
        pending.reject(new Error("libtorrent worker exited (" + code + ")."));
        this.pending.delete(id);
      }
      for (const [taskId, callbacks] of this.tasks) {
        callbacks.onState?.("engine-error");
        this.tasks.delete(taskId);
      }
    });
  }

  handleLine(line) {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.event) {
      const callbacks = this.tasks.get(String(message.taskId));
      if (!callbacks) return;
      if (message.event === "progress") callbacks.onProgress?.(message.data || {});
      else if (message.event === "state") callbacks.onState?.(message.state);
      else if (message.event === "diagnostic") {
        const entries = this.diagnostics.get(String(message.taskId)) || [];
        entries.push(String(message.message || "Unknown libtorrent alert"));
        if (entries.length > 80) entries.shift();
        this.diagnostics.set(String(message.taskId), entries);
        callbacks.onDiagnostic?.(entries[entries.length - 1]);
      }
      return;
    }
    const pending = this.pending.get(String(message.id));
    if (!pending) return;
    this.pending.delete(String(message.id));
    if (message.ok === false) pending.reject(new Error(message.error || "libtorrent worker request failed"));
    else pending.resolve(message.result);
  }

  request(method, params = {}) {
    this.ensureWorker();
    const id = String(++this.sequence);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.stdin.write(JSON.stringify({ id, method, params }) + "\n", error => {
        if (!error) return;
        this.pending.delete(id);
        reject(error);
      });
    });
  }

  async start(task, callbacks = {}) {
    // Register callbacks before the worker receives "start": tracker and peer
    // alerts can arrive immediately, before the start response reaches Node.
    this.tasks.set(task.id, callbacks);
    this.diagnostics.set(task.id, []);
    try {
      const result = await this.request("start", {
        taskId: task.id,
        magnet: task.magnet,
        downloadPath: path.resolve(task.downloadPath || process.cwd()),
        selectedFiles: Array.isArray(task.selectedFiles) ? task.selectedFiles : [],
        needsRescan: Boolean(task.needsRescan),
        media: task.media || {}
      });
      return { taskId: task.id, ...result };
    } catch (error) {
      this.tasks.delete(task.id);
      this.diagnostics.delete(task.id);
      throw error;
    }
  }

  async pause(handle) {
    return this.request("pause", { taskId: handle.taskId });
  }

  async resume(handle) {
    return this.request("resume", { taskId: handle.taskId });
  }

  async cancel(handle) {
    this.tasks.delete(handle.taskId);
    this.diagnostics.delete(handle.taskId);
    if (!this.worker) return false;
    return this.request("cancel", { taskId: handle.taskId });
  }

  async getStatus(handle) {
    const status = await this.request("status", { taskId: handle.taskId });
    return { ...status, diagnostics: [...(this.diagnostics.get(handle.taskId) || [])] };
  }

  async close() {
    const worker = this.worker;
    if (!worker) return;
    // A deliberate app shutdown must not look like an engine crash to Vivid.
    this.tasks.clear();
    try { await this.request("shutdown"); } catch {}
    if (this.worker === worker && worker.exitCode === null) {
      await Promise.race([
        new Promise(resolve => worker.once("exit", resolve)),
        new Promise(resolve => setTimeout(resolve, 1500))
      ]);
    }
    if (this.worker === worker && worker.exitCode === null && !worker.killed) worker.kill();
    if (this.worker === worker) this.worker = null;
  }
}

module.exports = { LibtorrentAdapter };
