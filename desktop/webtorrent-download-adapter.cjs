"use strict";

const path = require("node:path");

class WebTorrentAdapter {
  constructor({ client, clientFactory, WebTorrent } = {}) {
    this.id = "webtorrent";
    this.client = client || (clientFactory ? clientFactory() : new (WebTorrent || require("webtorrent"))());
    this.handles = new Map();
  }

  isAvailable() {
    return Boolean(this.client && !this.client.destroyed);
  }

  supports(task) {
    return typeof task?.magnet === "string" && task.magnet.startsWith("magnet:?");
  }

  attach(task, callbacks = {}) {
    return new Promise((resolve, reject) => {
      const torrent = this.client.add(task.magnet, { path: path.resolve(task.downloadPath || process.cwd()) });
      const handle = { task, torrent, callbacks, timer: null, paused: false };
      this.handles.set(task.id, handle);
      torrent.once("error", error => {
        callbacks.onState?.("engine-error");
        if (!handle.ready) reject(error);
      });
      torrent.once("done", () => callbacks.onState?.("complete"));
      torrent.on("metadata", () => {
        const files = torrent.files || [];
        const videos = files.filter(file => /\.(mp4|m4v|mkv|avi|mov|webm|ogv|mpg|mpeg|wmv|flv|ts|m2ts|3gp)$/i.test(file.name || ""));
        const extras = /(?:^|[ ._-])(?:sample|trailer|preview|featurette|bonus|behind[ ._-]*the[ ._-]*scenes)(?:[ ._-]|$)/i;
        let payload = videos.filter(file => !extras.test(file.name || ""));
        if (!payload.length) payload = videos;
        const selectedIndexes = Array.isArray(task.selectedFiles) ? task.selectedFiles.map(Number).filter(Number.isInteger) : [];
        if (selectedIndexes.length) payload = selectedIndexes.map(index => files[index]).filter(file => file && videos.includes(file));
        if (task.media?.media_type === "tv") {
          const season = Number(task.media.season);
          const episode = Number(task.media.episode);
          if (Number.isInteger(season) && season >= 0 && Number.isInteger(episode) && episode >= 0) {
            const seasonText = String(season).padStart(2, "0");
            const episodeText = String(episode).padStart(2, "0");
            const patterns = [
              new RegExp("\\bs" + seasonText + "e" + episodeText + "\\b", "i"),
              new RegExp("\\b" + season + "x" + episodeText + "\\b", "i"),
              new RegExp("\\b(?:episode|ep)[ ._-]*" + episodeText + "\\b", "i")
            ];
            const exactEpisode = payload.filter(file => patterns.some(pattern => pattern.test(file.name || "")));
            if (exactEpisode.length) payload = exactEpisode;
          }
        }
        for (const file of files) {
          if (payload.includes(file)) file.select();
          else file.deselect();
        }
        handle.ready = true;
        callbacks.onState?.("downloading");
        resolve(handle);
      });
      handle.timer = setInterval(() => {
        if (!handle.torrent) return;
        callbacks.onProgress?.({
          progress: Number(handle.torrent.progress) || 0,
          totalBytes: Number(handle.torrent.length) || 0,
          downloadedBytes: Number(handle.torrent.downloaded) || 0,
          downloadSpeed: Number(handle.torrent.downloadSpeed) || 0,
          uploadSpeed: Number(handle.torrent.uploadSpeed) || 0,
          peers: Number(handle.torrent.numPeers) || 0
        });
      }, 1500);
      handle.timer.unref?.();
    });
  }

  async start(task, callbacks = {}) {
    return this.attach(task, callbacks);
  }

  async pause(handle) {
    if (!handle?.torrent) return;
    const torrent = handle.torrent;
    if (handle.timer) clearInterval(handle.timer);
    handle.timer = null;
    handle.torrent = null;
    handle.paused = true;
    await new Promise((resolve, reject) => torrent.destroy({ destroyStore: false }, error => error ? reject(error) : resolve()));
  }

  async resume(handle) {
    if (!handle?.paused) return;
    handle.paused = false;
    handle.ready = false;
    handle.torrent = null;
    const resumed = await this.attach(handle.task, handle.callbacks);
    Object.assign(handle, resumed);
  }

  async cancel(handle) {
    if (!handle) return false;
    if (handle.timer) clearInterval(handle.timer);
    this.handles.delete(handle.task.id);
    const torrent = handle.torrent;
    handle.torrent = null;
    if (torrent) await new Promise((resolve, reject) => torrent.destroy({ destroyStore: true }, error => error ? reject(error) : resolve()));
    return true;
  }

  async getStatus(handle) {
    const torrent = handle?.torrent;
    if (!torrent) return { status: handle?.paused ? "paused" : "stopped" };
    return {
      status: torrent.done ? "complete" : "downloading",
      progress: Number(torrent.progress) || 0,
      totalBytes: Number(torrent.length) || 0,
      downloadedBytes: Number(torrent.downloaded) || 0,
      downloadSpeed: Number(torrent.downloadSpeed) || 0,
      peers: Number(torrent.numPeers) || 0
    };
  }
}

module.exports = { WebTorrentAdapter };
