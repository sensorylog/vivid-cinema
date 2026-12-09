"use strict";

const ENGINE_ORDER = Object.freeze(["libtorrent", "aria2", "webtorrent"]);

class DownloadEngineOrchestrator {
  constructor({ adapters = [], preferredEngine = "auto", onEvent = () => {} } = {}) {
    this.adapters = new Map(adapters.map(adapter => [adapter.id, adapter]));
    this.preferredEngine = preferredEngine;
    this.onEvent = onEvent;
    this.tasks = new Map();
  }

  availableAdapters(task) {
    const ordered = this.preferredEngine === "auto"
      ? ENGINE_ORDER
      : [this.preferredEngine, ...ENGINE_ORDER.filter(id => id !== this.preferredEngine)];
    return ordered.map(id => this.adapters.get(id)).filter(adapter =>
      adapter && adapter.isAvailable() && adapter.supports(task)
    );
  }

  async start(task, { engine = this.preferredEngine, allowFallback = true } = {}) {
    if (!task || typeof task.id !== "string" || !task.id || typeof task.magnet !== "string" || !task.magnet.startsWith("magnet:?")) {
      throw new TypeError("A task ID and valid magnet URI are required.");
    }
    if (this.tasks.has(task.id)) throw new Error("This download task is already managed.");
    const ordered = engine === "auto"
      ? ENGINE_ORDER
      : [engine, ...ENGINE_ORDER.filter(id => id !== engine)];
    const candidates = ordered.map(id => this.adapters.get(id)).filter(adapter =>
      adapter && adapter.isAvailable() && adapter.supports(task)
    );
    if (!candidates.length) throw new Error("No installed download engine can handle this task.");
    const attempts = [];
    let lastError;
    for (const adapter of candidates) {
      if (attempts.length && !allowFallback) break;
      const attempt = { engine: adapter.id, startedAt: Date.now(), status: "starting" };
      attempts.push(attempt);
      this.onEvent({ type: "engine-attempt", taskId: task.id, engine: adapter.id });
      try {
        const handle = await adapter.start(task, {
          onProgress: progress => this.onEvent({ type: "progress", taskId: task.id, engine: adapter.id, progress }),
          onState: state => this.onEvent({ type: "state", taskId: task.id, engine: adapter.id, state })
        });
        const record = { task, adapter, handle, attempts, status: "active" };
        this.tasks.set(task.id, record);
        this.onEvent({ type: "started", taskId: task.id, engine: adapter.id, attempts });
        return { taskId: task.id, engine: adapter.id, handle, attempts };
      } catch (error) {
        lastError = error;
        attempt.status = "failed";
        attempt.error = String(error?.message || error);
        this.onEvent({ type: "engine-failed", taskId: task.id, engine: adapter.id, error: attempt.error });
      }
    }
    const error = new Error("All compatible download engines failed: " + (lastError?.message || "unknown error"));
    error.attempts = attempts;
    throw error;
  }

  async pause(taskId) {
    const record = this.tasks.get(taskId);
    if (!record) throw new Error("Download task is not active.");
    await record.adapter.pause(record.handle);
    record.status = "paused";
    this.onEvent({ type: "paused", taskId, engine: record.adapter.id });
  }

  async resume(taskId) {
    const record = this.tasks.get(taskId);
    if (!record) throw new Error("Download task is not active.");
    await record.adapter.resume(record.handle);
    record.status = "active";
    this.onEvent({ type: "resumed", taskId, engine: record.adapter.id });
  }

  async cancel(taskId) {
    const record = this.tasks.get(taskId);
    if (!record) return false;
    await record.adapter.cancel(record.handle);
    record.status = "cancelled";
    this.tasks.delete(taskId);
    this.onEvent({ type: "cancelled", taskId, engine: record.adapter.id });
    return true;
  }

  async getStatus(taskId) {
    const record = this.tasks.get(taskId);
    if (!record) return null;
    return { taskId, engine: record.adapter.id, status: record.status, ...(await record.adapter.getStatus(record.handle)) };
  }

  async finish(taskId) {
    const record = this.tasks.get(taskId);
    if (!record) return false;
    await record.adapter.cancel(record.handle);
    this.tasks.delete(taskId);
    this.onEvent({ type: "finished", taskId, engine: record.adapter.id });
    return true;
  }

  forget(taskId) {
    return this.tasks.delete(taskId);
  }

  async shutdown() {
    const adapters = [...this.adapters.values()];
    for (const adapter of adapters) {
      if (typeof adapter.close === "function") await adapter.close().catch(() => {});
    }
    this.tasks.clear();
  }
}

module.exports = { DownloadEngineOrchestrator, ENGINE_ORDER };
