"use strict";
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const crypto = require("node:crypto");
const { matchesSelectedRelease, classifyReleaseQuality } = require("./download-release-identity.cjs");
let TorrentSearchApi = null;
function getTorrentSearchApi() {
  if (!TorrentSearchApi) {
    TorrentSearchApi = require("torrent-search-api");
    TorrentSearchApi.enablePublicProviders();
  }
  return TorrentSearchApi;
}

const VIDEO_EXTENSIONS = /\.(mp4|m4v|mkv|avi|mov|webm|ogv|mpg|mpeg|wmv|flv|ts|m2ts|3gp)$/i;
 // Maintained public tracker endpoints provide extra discovery paths for
 // magnets with missing or unreliable tracker metadata.
const FALLBACK_TRACKERS = Object.freeze([
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://open.demonii.com:1337/announce",
  "udp://tracker.qu.ax:6969/announce",
  "udp://explodie.org:6969/announce",
  "http://tracker2.dler.org:80/announce",
  "http://tracker.renfei.net:8080/announce"
]);
const safeText = (value, max = 180) => String(value || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, max);
const roundProgress = torrent => Math.round((Number(torrent?.progress) || 0) * 1000) / 10;
function parseByteSize(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.floor(value);
  const match = String(value || "").trim().match(/^([0-9]+(?:\.[0-9]+)?)\s*(B|KB|KIB|MB|MIB|GB|GIB|TB|TIB)?$/i);
  if (!match) return 0;
  const amount = Number(match[1]);
  const unit = String(match[2] || "B").toUpperCase();
  const powers = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, TIB: 1024 ** 4 };
  return Number.isFinite(amount) && amount > 0 ? Math.floor(amount * powers[unit]) : 0;
}

// Movie torrents often bundle samples, trailers and unrelated extras. The
// selector skips those and narrows identifiable season packs to the requested
// episode, while retaining all candidate videos when filenames are ambiguous.
function selectVideoPayload(torrent, media = {}) {
  const files = Array.isArray(torrent?.files) ? torrent.files : [];
  const videos = files.filter(file => VIDEO_EXTENSIONS.test(String(file?.name || "")));
  if (!videos.length) return { videoFiles: 0, deselectedFiles: 0 };
  // Skip common extras without risking a zero-file selection.
  const extraPattern = /(?:^|[ ._-])(?:sample|trailer|preview|featurette|bonus|behind[ ._-]*the[ ._-]*scenes)(?:[ ._-]|$)/i;
  let selected = videos.filter(file => !extraPattern.test(String(file.name || "")));
  if (!selected.length) selected = videos;
  // For season packs, select only files whose names identify the requested
  // season and episode. If filenames are ambiguous, do not guess.
  if (media.media_type === "tv") {
    const season = Number(media.season);
    const episode = Number(media.episode);
    if (Number.isInteger(season) && season >= 0 && Number.isInteger(episode) && episode >= 0) {
      const seasonText = String(season).padStart(2, "0");
      const episodeText = String(episode).padStart(2, "0");
      const patterns = [
        new RegExp("\\bs" + seasonText + "e" + episodeText + "\\b", "i"),
        new RegExp("\\b" + season + "x" + episodeText + "\\b", "i"),
        new RegExp("\\b(?:episode|ep)[ ._-]*" + episodeText + "\\b", "i")
      ];
      const exactEpisodeFiles = selected.filter(file => patterns.some(pattern => pattern.test(String(file.name || ""))));
      if (exactEpisodeFiles.length) selected = exactEpisodeFiles;
    }
  }
  let deselectedFiles = 0;
  for (const file of files) {
    if (selected.includes(file)) continue;
    if (typeof file.deselect === "function") {
      file.deselect();
      deselectedFiles += 1;
    }
  }
  for (const file of selected) {
    if (typeof file.select === "function") file.select();
  }
  return { videoFiles: selected.length, deselectedFiles };
}

function dedupeSearchRows(rows) {
  const unique = new Map();
  for (const source of Array.isArray(rows) ? rows : []) {
    if (!source || !source.title) continue;
    const title = safeText(source.title, 300);
    const magnet = typeof source.magnet === "string" ? source.magnet : "";
    const hash = (magnet.match(/[?&]xt=urn:btih:([a-f0-9]{40}|[a-z2-7]{32})/i) || [])[1]
      || safeText(source.infoHash || source.info_hash || "", 80).toLowerCase();
    const normalizedTitle = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const size = safeText(source.size, 40).toLowerCase();
    const provider = safeText(source.provider || "Torrent provider", 80);
    // Provider must be initialized before it is used in the fallback key.
    const key = hash ? "btih:" + hash.toLowerCase() : magnet ? "magnet:" + magnet : "unverified-release:" + normalizedTitle + "|" + size;
    const existing = unique.get(key);
    if (!existing) {
      unique.set(key, { source, title, magnet, seeds: Math.max(0, Number(source.seeds) || 0), peers: Math.max(0, Number(source.peers) || 0), size: safeText(source.size, 40), providers: new Set([provider]) });
      continue;
    }
    existing.providers.add(provider);
    existing.seeds = Math.max(existing.seeds, Number(source.seeds) || 0);
    existing.peers = Math.max(existing.peers, Number(source.peers) || 0);
    if (!existing.magnet && magnet) existing.magnet = magnet;
    if ((Number(source.seeds) || 0) > (Number(existing.source.seeds) || 0)) { existing.source = source; existing.title = title; }
  }
  return unique;
}

function filterVerifiedSearchEntries(entries, media) {
  if (!media || !["movie", "tv"].includes(media.media_type) || !safeText(media.title, 160)) throw new Error("Choose a movie or episode before searching for downloads.");
  return (Array.isArray(entries) ? entries : []).filter(entry => {
    const title = safeText(entry?.title, 300);
    if (!matchesSelectedRelease(media, { title })) return false;
    if (media.media_type !== "movie") return true;
    const year = String(media.year ?? "").match(/^(19|20)\d{2}$/)?.[0];
    if (!year) return true;
    const years = title.match(/\b(?:19|20)\d{2}\b/g) || [];
    return years.length === 0 || years.every(candidate => candidate === year);
  });
}

function rankSearchEntries(entries) {
  const qualityRank = { "4320p": 7, "2160p": 6, "1440p": 5, "1080p": 4, "720p": 3, "480p": 2, "low": 1, "unknown": 0 };
  return [...(Array.isArray(entries) ? entries : [])].sort((a, b) => {
    // Best explicitly advertised resolution first. Size is a tie-breaker only.
    const qualityDifference = (qualityRank[classifyReleaseQuality(b.title)] || 0) -
      (qualityRank[classifyReleaseQuality(a.title)] || 0);
    if (qualityDifference) return qualityDifference;
    const seedDifference = (Number(b.seeds) || 0) - (Number(a.seeds) || 0);
    if (seedDifference) return seedDifference;
    const sizeA = parseByteSize(a.size) || Number.MAX_SAFE_INTEGER;
    const sizeB = parseByteSize(b.size) || Number.MAX_SAFE_INTEGER;
    return sizeA - sizeB || (Number(b.peers) || 0) - (Number(a.peers) || 0);
  });
}

class DesktopDownloadEngine {
  constructor({ app, BrowserWindow, dialog, shell, deferTorrentClient = false, ownerId = "guest", legacyStorage = false }) {
    Object.assign(this, { app, BrowserWindow, dialog, shell });
    // Do not set uploadLimit: 0: WebTorrent applies it to all outgoing peer traffic,
    // including handshakes and piece requests needed to download. Disable payload
    // uploads per torrent instead, while leaving protocol traffic unrestricted.
    this.ownerId = String(ownerId || "guest").trim().slice(0, 256) || "guest";
    this.legacyStorage = Boolean(legacyStorage);
    const ownerHash = crypto.createHash("sha256").update(this.ownerId).digest("hex").slice(0, 32);
    this.clientError = null;
    this.nativeOrchestrator = null;
    this.nativeAdapters = null;
    this.deferTorrentClient = Boolean(deferTorrentClient);
    this.jobs = new Map();
    this.searchResults = new Map();
    this.playbackPositions = new Map();
    this.persistQueue = Promise.resolve();
    this.maxConcurrentDownloads = 3;
    this.downloadQueue = [];
    this.queuedDownloadIds = new Set();
    this.activeDownloadIds = new Set();
    this.queuePumpRunning = false;
    this.isShuttingDown = false;
    this.downloadPath = this.legacyStorage
      ? path.join(app.getPath("downloads"), "Vivid Cinema")
      : path.join(app.getPath("downloads"), "Vivid Cinema", ownerHash);
    this.statePath = this.legacyStorage
      ? path.join(app.getPath("userData"), "vivid-downloads.json")
      : path.join(app.getPath("userData"), "vivid-downloads", ownerHash + ".json");
    // Keep each job's .torrent metadata outside the user-visible download
    // folder so a resumed magnet can recover metadata without relying on a
    // tracker or peer to resend it after every pause/restart.
    this.torrentMetadataPath = this.statePath + ".metadata";
    fs.mkdirSync(this.downloadPath, { recursive: true });
    // The Windows library only needs the download index to display and play
    // completed files. Defer WebTorrent itself until a search/start/resume action.
    if (!this.deferTorrentClient) this.createClient();
    this.ready = this.restore();
  }


  ensureNativeOrchestrator() {
    if (this.nativeOrchestrator) return this.nativeOrchestrator;
    const { DownloadEngineOrchestrator } = require("./download-engine-orchestrator.cjs");
    const { LibtorrentAdapter } = require("./libtorrent-download-adapter.cjs");
    const { Aria2Adapter } = require("./aria2-download-adapter.cjs");
    const ownerHash = crypto.createHash("sha256").update(this.ownerId).digest("hex").slice(0, 32);
    const appPath = typeof this.app.getAppPath === "function" ? this.app.getAppPath() : process.cwd();
    const resourcesPath = this.app.isPackaged ? process.resourcesPath : path.join(appPath, "resources");
    this.nativeAdapters = [
      new LibtorrentAdapter({ resourcesPath }),
      new Aria2Adapter({
        resourcesPath,
        userDataPath: path.join(this.app.getPath("userData"), "download-engines", "aria2", ownerHash)
      })
    ];
    this.nativeOrchestrator = new DownloadEngineOrchestrator({
      adapters: this.nativeAdapters,
      preferredEngine: "auto",
      onEvent: event => this.handleNativeEngineEvent(event)
    });
    return this.nativeOrchestrator;
  }

  handleNativeEngineEvent(event) {
    if (this.isShuttingDown) return;
    const job = this.jobs.get(String(event.taskId || ""));
    if (!job) return;
    if (event.type === "started") {
      job.engineId = event.engine;
      job.phase = job.needsRescan ? "Verifying saved download" : "Connecting to peers";
      job.status = job.needsRescan ? "verifying" : "downloading";
      void this.persist().catch(error => console.warn("Download state save failed:", error.message));
    } else if (event.type === "progress") {
      const progress = event.progress || {};
      const reportedProgress = Number(progress.progress);
      if (!job.needsRescan || progress.status === "complete") {
        if (Number.isFinite(reportedProgress)) job.progress = Math.round(reportedProgress * 1000) / 10;
        if (Number.isFinite(Number(progress.downloadedBytes))) job.downloaded = Number(progress.downloadedBytes);
        if (Number.isFinite(Number(progress.totalBytes))) job.total = Number(progress.totalBytes);
      }
      job.nativeStats = {
        downloadSpeed: Number(progress.downloadSpeed) || 0,
        uploadSpeed: Number(progress.uploadSpeed) || 0,
        peers: Number(progress.peers) || 0,
        seeds: Number(progress.seeds) || 0
      };
      if (job.status === "downloading") {
        job.phase = job.nativeStats.peers > 0
          ? (job.downloaded > 0 ? "Receiving data" : "Connected · waiting for data")
          : "Waiting for peers";
      }
      this.send("vivid-download-progress", this.snapshot(job));
      if (!job.persistTimer) {
        job.persistTimer = setTimeout(() => {
          job.persistTimer = null;
          void this.persist().catch(error => console.warn("Download state save failed:", error.message));
        }, 2000);
        job.persistTimer.unref?.();
      }
    } else if (event.type === "state") {
      if (event.state === "complete") {
        if (job.nativeFinalizing) return;
        job.nativeFinalizing = true;
        job.status = "verifying";
        job.phase = "Checking final download size";
        void this.verifyNativeCompletion(job);
      } else if (event.state === "engine-error" || event.state === "error") {
        const orchestrator = this.ensureNativeOrchestrator();
        const failedEngine = job.engineId || "native";
        job.engineHandle = null;
        job.needsRescan = Number(job.downloaded) > 0;
        if (!job.engineFallbackAttempted) {
          job.engineFallbackAttempted = true;
          job.engineId = "webtorrent";
          job.forceWebTorrent = true;
          job.status = "queued";
          job.phase = "Recovering with alternate download engine";
          job.error = "Switching from " + failedEngine + " to WebTorrent; existing data will be rechecked.";
          void orchestrator.cancel(job.id).catch(() => orchestrator.forget(job.id)).finally(() => {
            const fallbackStarted = this.attachTorrent(job);
            if (!fallbackStarted) this.releaseDownloadSlot(job.id);
            void this.persist().catch(error => console.warn("Download state save failed:", error.message));
          });
        } else {
          job.status = "failed";
          job.phase = "Download engine stopped";
          job.error = "The " + failedEngine + " download engine stopped unexpectedly.";
          orchestrator.forget(job.id);
          void this.persist().catch(error => console.warn("Download state save failed:", error.message));
          this.send("vivid-download-error", { id: job.id, message: job.error });
        }
      } else if (event.state === "verifying") {
        job.status = "verifying";
        job.phase = "Verifying saved download";
        this.send("vivid-download-progress", this.snapshot(job));
      } else if (["downloading", "active", "waiting"].includes(event.state)) {
        // libtorrent reports "downloading" only after its hash recheck has
        // finished; aria2 reports "active" after its integrity check gate.
        job.needsRescan = false;
        job.status = "downloading";
        job.phase = job.nativeStats?.peers > 0 ? "Receiving data" : "Waiting for peers";
        this.send("vivid-download-progress", this.snapshot(job));
      } else if (event.state === "paused") {
        job.status = "paused";
        job.phase = "Paused";
        this.send("vivid-download-progress", this.snapshot(job));
      } else if (event.state === "removed") {
        job.status = "failed";
        job.phase = "Download task removed";
        job.error = "The download engine removed this task unexpectedly.";
        void this.persist().catch(error => console.warn("Download state save failed:", error.message));
        this.send("vivid-download-error", { id: job.id, message: job.error });
        this.releaseDownloadSlot(job.id);
      }
    }
  }

  async verifyNativeCompletion(job) {
    try {
      // Read the final counters directly from the owning engine. This is
      // important after resume: the last progress event may have been emitted
      // while a saved torrent was still being hash-checked.
      const status = await this.ensureNativeOrchestrator().getStatus(job.id);
      if (!status) throw new Error("The download engine could not verify the completed task.");
      const progress = Number(status.progress);
      const downloadedBytes = Number(status.downloadedBytes);
      const totalBytes = Number(status.totalBytes);
      if (Number.isFinite(progress)) job.progress = Math.round(progress * 1000) / 10;
      if (Number.isFinite(downloadedBytes)) job.downloaded = downloadedBytes;
      if (Number.isFinite(totalBytes)) job.total = totalBytes;
      if (job.total <= 0 || job.downloaded + 1 < job.total || job.progress < 99.9) {
        throw new Error("The download engine reported completion before the full file size was received. The partial file was not marked as saved.");
      }
      job.needsRescan = false;
      job.phase = "Verifying downloaded files";
      await this.finalizeNativeJob(job);
    } catch (error) {
      job.status = "failed";
      job.phase = "Download integrity check failed";
      job.nativeFinalizing = false;
      job.error = safeText(error?.message || "The completed download failed its size check.", 300);
      await this.persist().catch(saveError => console.warn("Download state save failed:", saveError.message));
      this.send("vivid-download-error", { id: job.id, message: job.error });
      this.releaseDownloadSlot(job.id);
    }
  }

  async finalizeNativeJob(job) {
    try {
      const root = path.resolve(job.downloadPath || path.join(this.downloadPath, job.id));
      const realRoot = fs.realpathSync(root);
      const found = [];
      const visit = directory => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
          const target = path.join(directory, entry.name);
          if (entry.isDirectory()) visit(target);
          else if (entry.isFile() && VIDEO_EXTENSIONS.test(entry.name) &&
            !/(?:^|[ ._-])(?:sample|trailer|preview|featurette|bonus|behind[ ._-]*the[ ._-]*scenes)(?:[ ._-]|$)/i.test(entry.name)) {
            const real = fs.realpathSync(target);
            if (!real.startsWith(realRoot + path.sep)) continue;
            const stat = fs.statSync(real);
            if (stat.size > 0) found.push({ name: safeText(entry.name, 300), path: real, size: stat.size });
          }
        }
      };
      visit(root);
      let selected = found;
      if (job.media?.media_type === "tv") {
        const season = Number(job.media.season);
        const episode = Number(job.media.episode);
        if (Number.isInteger(season) && Number.isInteger(episode)) {
          const s = String(season).padStart(2, "0"), e = String(episode).padStart(2, "0");
          const patterns = [new RegExp("\\bs" + s + "e" + e + "\\b", "i"), new RegExp("\\b" + season + "x" + e + "\\b", "i")];
          const exact = found.filter(file => patterns.some(pattern => pattern.test(file.name)));
          if (exact.length) selected = exact;
        }
      }
      selected.sort((a, b) => b.size - a.size);
      const payloadBytes = selected.reduce((sum, file) => sum + file.size, 0);
      const advertisedBytes = Number(job.expectedSizeBytes) || 0;
      const minimumExpectedBytes = advertisedBytes > 0 && job.media?.media_type !== "tv"
        ? Math.max(1024 * 1024, advertisedBytes * 0.25)
        : 1024 * 1024;
      if (!selected.length || payloadBytes < minimumExpectedBytes) {
        throw new Error(advertisedBytes > 0 && job.media?.media_type !== "tv"
          ? "The downloaded video is much smaller than the size advertised by the selected release. It may be incomplete or the source may be incorrect."
          : "The downloaded video is too small to be a complete movie or episode. The partial file was not marked as saved.");
      }
      job.files = selected;
      job.filePath = selected[0]?.path || null;
      job.status = selected.length ? "completed" : "failed";
      job.phase = selected.length ? "Downloaded" : "Could not find a playable video";
      job.error = selected.length ? null : "The release finished, but no playable video file was found.";
      job.progress = selected.length ? 100 : Number(job.progress) || 0;
      job.engineHandle = null;
      job.needsRescan = false;
      if (job.engineId) await this.ensureNativeOrchestrator().finish(job.id).catch(() => this.ensureNativeOrchestrator().forget(job.id));
      await this.persist();
      this.send(selected.length ? "vivid-download-complete" : "vivid-download-error",
        selected.length ? { ...this.snapshot(job), filePath: job.filePath } : { id: job.id, message: job.error });
      this.releaseDownloadSlot(job.id);
    } catch (error) {
      job.status = "failed";
      job.phase = "Could not verify downloaded files";
      job.needsRescan = true;
      job.error = safeText(error?.message || "Could not verify downloaded files", 300);
      await this.persist().catch(saveError => console.warn("Download state save failed:", saveError.message));
      this.send("vivid-download-error", { id: job.id, message: job.error });
      this.releaseDownloadSlot(job.id);
    }
  }

  async attachNativeEngine(job) {
    const orchestrator = this.ensureNativeOrchestrator();
    job.nativeFinalizing = false;
    job.status = job.needsRescan ? "verifying" : "downloading";
    job.phase = job.needsRescan ? "Checking saved download" : "Starting download engine";
    job.error = null;
    const task = {
      id: job.id, magnet: job.magnet,
      downloadPath: job.downloadPath || path.join(this.downloadPath, job.id),
      media: job.media,
      needsRescan: Boolean(job.needsRescan)
    };
    try {
      const resumedInMemory = Boolean(orchestrator.tasks.has(job.id));
      let result;
      if (resumedInMemory) {
        await orchestrator.resume(job.id);
        const record = orchestrator.tasks.get(job.id);
        result = { engine: record.adapter.id, handle: record.handle };
      } else {
        result = await orchestrator.start(task, {
          engine: ["libtorrent", "aria2"].includes(job.engineId) ? job.engineId : "auto",
          allowFallback: true
        });
      }
      job.engineId = result.engine;
      job.engineHandle = result.handle;
      job.nativeStats = job.nativeStats || {};
      job.status = job.needsRescan && !resumedInMemory ? "verifying" : "downloading";
      job.phase = job.status === "verifying" ? "Verifying saved download" : "Connecting to peers";
      if (resumedInMemory) job.needsRescan = false;
      await this.persist();
      this.send("vivid-download-progress", this.snapshot(job));
      return true;
    } catch (error) {
      // Keep the existing, proven WebTorrent path as the safe fallback until a
      // native helper is installed and has demonstrated that it can start.
      job.engineId = "webtorrent";
      job.engineHandle = null;
      job.forceWebTorrent = true;
      job.error = safeText(error?.message || "Native engine unavailable", 300);
      const fallbackStarted = this.attachTorrent(job);
      if (!fallbackStarted) this.releaseDownloadSlot(job.id);
      return false;
    }
  }

  createClient() {
    const WebTorrent = require("webtorrent");
    const client = new WebTorrent();
    this.client = client;
    client.on("error", error => {
      // A fatal WebTorrent client error destroys that client and every torrent
      // attached to it. Preserve each job's verified progress and replace the
      // client so Resume can reattach to the existing on-disk torrent store.
      if (this.client !== client) return;
      this.clientError = safeText(error?.message || "Torrent engine failed", 240);
      for (const job of this.jobs.values()) {
        const torrent = job.torrent;
        if (!torrent || !["downloading", "verifying"].includes(job.status)) continue;
        if (job.statusTimer) clearInterval(job.statusTimer);
        job.statusTimer = null;
        if (job.persistTimer) clearTimeout(job.persistTimer);
        job.persistTimer = null;
        job.progress = Math.max(Number(job.progress) || 0, roundProgress(torrent));
        job.downloaded = Math.max(Number(job.downloaded) || 0, Number(torrent.downloaded) || 0);
        job.total = Math.max(Number(job.total) || 0, Number(torrent.length) || 0);
        job.status = "failed";
        job.phase = "Torrent engine error";
        job.needsRescan = job.downloaded > 0;
        job.error = "Torrent engine stopped: " + this.clientError;
        job.torrent = null;
        this.send("vivid-download-error", { id: job.id, message: job.error });
      }
      this.createClient();
      void this.persist().catch(saveError => console.warn("Download state save failed:", saveError.message));
    });
  }

  send(channel, data) {
    for (const win of this.BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel, data);
    }
  }

  async persist() {
    const rows = [...this.jobs.values()].map(job => ({
      id: job.id, title: job.title, resultTitle: job.resultTitle,
      media: job.media, magnet: job.magnet, expectedSizeBytes: Number(job.expectedSizeBytes) || 0,
      engineId: job.engineId || "webtorrent", status: job.status, phase: job.phase || null, downloadPath: job.downloadPath || this.downloadPath,
      filePath: job.filePath || null, files: Array.isArray(job.files) ? job.files : [],
      error: job.error || null, progress: job.progress || 0, downloaded: job.downloaded || 0, total: job.total || 0,
      needsRescan: Boolean(job.needsRescan), createdAt: job.createdAt, updatedAt: Date.now()
    }));
    const state = JSON.stringify({ version: 2, ownerId: this.ownerId, downloadPath: this.downloadPath, jobs: rows, playbackPositions: Object.fromEntries(this.playbackPositions) }, null, 2);
    this.persistQueue = this.persistQueue.catch(() => {}).then(async () => {
      await fsp.mkdir(path.dirname(this.statePath), { recursive: true });
      const temporary = this.statePath + ".tmp";
      await fsp.writeFile(temporary, state, "utf8");
      await fsp.rename(temporary, this.statePath);
    });
    return this.persistQueue;
  }

  async restore() {
    try {
      const state = JSON.parse(await fsp.readFile(this.statePath, "utf8"));
      if (state.ownerId && String(state.ownerId) !== this.ownerId) {
        throw new Error("Download metadata belongs to a different Vivid profile.");
      }
      if (!this.legacyStorage && !state.ownerId) {
        throw new Error("Unscoped legacy download metadata cannot be opened in a profile-specific library.");
      }
      if (state.playbackPositions && typeof state.playbackPositions === "object") {
        for (const [key, value] of Object.entries(state.playbackPositions)) {
          if (typeof key === "string" && Number.isFinite(Number(value)) && Number(value) >= 0) this.playbackPositions.set(key, Number(value));
        }
      }
      if (typeof state.downloadPath === "string" && path.isAbsolute(state.downloadPath)) {
        this.downloadPath = state.downloadPath;
      }
      await fsp.mkdir(this.downloadPath, { recursive: true });
      for (const row of Array.isArray(state.jobs) ? state.jobs : []) {
        if (!row || typeof row.id !== "string" || typeof row.magnet !== "string" || !row.magnet.startsWith("magnet:?")) continue;
        // Cancelled rows from older versions are stale history, not active downloads.
        if (row.status === "cancelled") continue;
        const candidateFiles = Array.isArray(row.files)
          ? row.files.filter(file => file && typeof file.path === "string" && path.isAbsolute(file.path))
          : [];
        const existingFiles = await Promise.all(candidateFiles.map(async file => {
          try { await fsp.access(file.path); return file; }
          catch { return null; }
        }));
        const files = existingFiles.filter(Boolean);
        if (!files.length && row.filePath) {
          try {
            await fsp.access(row.filePath);
            files.push({ name: path.basename(row.filePath), path: row.filePath, size: 0 });
          } catch {}
        }
        const status = row.status === "completed" && files.length
          ? "completed"
          : row.status === "queued" ? "queued"
          : ["cancelled", "failed"].includes(row.status) ? row.status : "paused";
        const engineId = row.engineId === "auto" ? "auto" :
          ["libtorrent", "aria2", "webtorrent"].includes(row.engineId) ? row.engineId : "webtorrent";
        this.jobs.set(row.id, { ...row, engineId, phase: row.phase || null, files, filePath: files[0]?.path || row.filePath || null, downloadPath: path.isAbsolute(row.downloadPath || "") ? row.downloadPath : this.downloadPath, needsRescan: !["completed", "cancelled"].includes(status), status, torrent: null, engineHandle: null, error: row.error || null });
      }
      const queued = [...this.jobs.values()]
        .filter(job => job.status === "queued")
        .sort((a, b) => Number(a.createdAt) - Number(b.createdAt));
      for (const job of queued) {
        this.downloadQueue.push(job.id);
        this.queuedDownloadIds.add(job.id);
      }
      this.pumpDownloadQueue();
      await this.persist();
    } catch (error) {
      if (error.code !== "ENOENT") console.warn("Could not restore Vivid downloads:", error.message);
    }
  }

  enqueueDownload(job) {
    if (!job || this.isShuttingDown) return false;
    const id = String(job.id);
    if (this.activeDownloadIds.has(id) || this.queuedDownloadIds.has(id)) return true;
    job.status = "queued";
    job.phase = "Queued";
    job.error = null;
    job.engineFallbackAttempted = false;
    job.nativeFinalizing = false;
    this.downloadQueue.push(id);
    this.queuedDownloadIds.add(id);
    this.pumpDownloadQueue();
    return true;
  }

  removeQueuedDownload(id) {
    const key = String(id);
    if (!this.queuedDownloadIds.delete(key)) return false;
    this.downloadQueue = this.downloadQueue.filter(item => item !== key);
    return true;
  }

  pumpDownloadQueue() {
    if (this.queuePumpRunning || this.isShuttingDown) return;
    this.queuePumpRunning = true;
    try {
      while (this.activeDownloadIds.size < this.maxConcurrentDownloads && this.downloadQueue.length) {
        const id = this.downloadQueue.shift();
        this.queuedDownloadIds.delete(id);
        const job = this.jobs.get(id);
        if (!job || job.status !== "queued") continue;
        this.activeDownloadIds.add(id);
        let attached = false;
        try {
          attached = this.attachTorrent(job) !== false;
        } catch (error) {
          job.status = "failed";
          job.phase = "Could not start download";
          job.error = safeText(error?.message || "Could not start download", 300);
          void this.persist().catch(saveError => console.warn("Download state save failed:", saveError.message));
          this.send("vivid-download-error", { id: job.id, message: job.error });
        }
        if (!attached) this.releaseDownloadSlot(id);
      }
    } finally {
      this.queuePumpRunning = false;
    }
  }

  releaseDownloadSlot(id) {
    this.activeDownloadIds.delete(String(id));
    this.pumpDownloadQueue();
  }

  async search(query, media) {
    await this.ready;
    const term = safeText(query, 160);
    if (term.length < 2) throw new Error("Enter at least two characters.");
    // Keep one broad query as the reliability fallback and probe common
    // compact-release resolutions in parallel. Provider failures are isolated.
    const api = getTorrentSearchApi();
    const queryPlan = [
      { query: term, limit: 60, required: true },
      { query: term + " 480p", limit: 30, required: false },
      { query: term + " 720p", limit: 30, required: false },
      { query: term + " 1080p", limit: 30, required: false }
    ];
    const rows = [];
    const batches = await Promise.allSettled(
      queryPlan.map(plan => api.search(plan.query, "All", plan.limit))
    );
    if (batches[0]?.status === "rejected") throw batches[0].reason;
    for (const batch of batches) {
      if (batch.status === "fulfilled" && Array.isArray(batch.value)) rows.push(...batch.value);
    }
    const unique = dedupeSearchRows(rows);
    const verified = filterVerifiedSearchEntries([...unique.values()], media);
    const results = rankSearchEntries(verified)
      .map(entry => {
        const id = crypto.randomUUID();
        const trustedSource = { ...entry.source, magnet: entry.magnet || entry.source.magnet };
        this.searchResults.set(id, trustedSource);
        return {
          id, title: entry.title,
          provider: [...entry.providers].join(" · "),
          seeds: entry.seeds, peers: entry.peers, size: entry.size,
          quality: classifyReleaseQuality(entry.title),
          sizeBytes: parseByteSize(entry.size),
          magnet: entry.magnet || null
        };
      });
    // Bound stale renderer references without invalidating the current small
    // multi-episode batch (up to five selections).
    if (this.searchResults.size > 600) {
      for (const key of this.searchResults.keys()) {
        this.searchResults.delete(key);
        if (this.searchResults.size <= 400) break;
      }
    }
    return results;
  }

  async chooseFolder() {
    const result = await this.dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
    if (!result.canceled && result.filePaths[0]) {
      this.downloadPath = result.filePaths[0];
      await this.persist();
    }
    return this.downloadPath;
  }

  async start(result, media = {}) {
    await this.ready;
    const source = result && this.searchResults.get(String(result.id));
    if (!source) throw new Error("Search result expired. Search again and choose a result.");
    // Renderer data is untrusted: re-check the provider-owned title against the
    // selected catalogue identity here, immediately before resolving the magnet.
    if (!matchesSelectedRelease(media, { title: safeText(source.title, 300) })) {
      throw new Error("This release does not match the selected title, year, season and episode. Search again and choose an exact match.");
    }
    // Never accept a magnet URL supplied back by the renderer. Resolve only the
    // magnet attached to the server-side search result record.
    const magnet = source.magnet || await getTorrentSearchApi().getMagnet(source);
    if (typeof magnet !== "string" || !magnet.startsWith("magnet:?")) throw new Error("No valid magnet link was returned.");
    const id = crypto.randomUUID();
    const job = {
      id, title: safeText(media.title), resultTitle: safeText(source.title, 300),
      media: { id: safeText(media.id, 80), media_type: media.media_type === "tv" ? "tv" : "movie",
        title: safeText(media.title), year: safeText(media.year, 4), season: Number.isInteger(Number(media.season)) ? Number(media.season) : null,
        episode: Number.isInteger(Number(media.episode)) ? Number(media.episode) : null,
        episodeTitle: safeText(media.episodeTitle, 180) },
      magnet, expectedSizeBytes: parseByteSize(source.size), status: "queued", engineId: "auto",
      torrent: null, filePath: null, downloadPath: path.join(this.downloadPath, id), error: null, createdAt: Date.now()
    };
    this.jobs.set(id, job);
    this.enqueueDownload(job);
    await this.persist();
    return { id, status: job.status };
  }

  attachTorrent(job) {
    const nativeTask = {
      id: job.id, magnet: job.magnet,
      downloadPath: job.downloadPath || path.join(this.downloadPath, job.id),
      media: job.media
    };
    if (!job.forceWebTorrent && job.engineId !== "webtorrent") {
      const orchestrator = this.ensureNativeOrchestrator();
      if (orchestrator.availableAdapters(nativeTask).length) {
        void this.attachNativeEngine(job);
        return true;
      }
    }
    job.engineId = "webtorrent";
    job.status = job.needsRescan ? "verifying" : "downloading";
    job.phase = job.needsRescan ? "Verifying saved download" : "Connecting to peers";
    job.error = null;
    const jobPath = job.downloadPath || this.downloadPath;
    let torrent;
    try {
      if (!this.client || this.client.destroyed) this.createClient();
      fs.mkdirSync(jobPath, { recursive: true });
      let torrentSource = job.magnet;
      if (job.needsRescan) {
        const cachedMetadataPath = path.join(this.torrentMetadataPath, job.id + ".torrent");
        try {
          const cachedMetadata = fs.readFileSync(cachedMetadataPath);
          if (cachedMetadata.length) {
            torrentSource = cachedMetadata;
            job.resumeMetadataSource = "cached-torrent";
          }
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          job.resumeMetadataSource = "magnet";
        }
      }
      torrent = this.client.add(torrentSource, { path: jobPath, uploads: 0, announce: FALLBACK_TRACKERS });
    } catch (error) {
      job.status = "failed";
      job.phase = "Could not restart saved download";
      job.needsRescan = Number(job.downloaded) > 0;
      job.error = safeText(error?.message || "Could not resume this download", 300);
      job.torrent = null;
      this.send("vivid-download-error", { id: job.id, message: job.error });
      void this.persist().catch(saveError => console.warn("Download state save failed:", saveError.message));
      return false;
    }
    job.torrent = torrent;
    const publish = () => {
      // A newly attached torrent has an empty in-memory bitfield until the
      // saved store has been rescanned. Do not replace persisted progress with
      // that temporary zero; the successful rescan calls publish again.
      if (!job.needsRescan) job.progress = roundProgress(torrent);
      job.downloaded = Number(torrent.downloaded) || job.downloaded || 0;
      job.total = Number(torrent.length) || job.total || 0;
      job.phase = job.needsRescan
        ? "Verifying saved download"
        : torrent.ready
          ? (torrent.numPeers > 0 ? (job.downloaded > 0 ? "Receiving data" : "Connected · waiting for data") : "Waiting for peers")
          : "Finding peers and metadata";
      const payload = this.snapshot(job);
      this.send("vivid-download-progress", payload);
      if (!job.persistTimer) {
        job.persistTimer = setTimeout(() => {
          job.persistTimer = null;
          void this.persist().catch(error => console.warn("Download state save failed:", error.message));
        }, 2000);
        job.persistTimer.unref?.();
      }
    };
    let readyHandled = false;
    const handleTorrentReady = () => {
      if (readyHandled || job.torrent !== torrent || !job.needsRescan) return;
      readyHandled = true;
      // WebTorrent 1.9.7 verifies the existing filesystem store before it emits
      // "ready". Calling rescanFiles here performs a second full piece-hash pass
      // and can stall Windows resume. The ready event is the verification gate.
      job.needsRescan = false;
      job.status = "downloading";
      publish();
      void this.persist().catch(saveError => console.warn("Download state save failed:", saveError.message));
    };
    torrent.on("ready", handleTorrentReady);
    const publishWhenReady = () => { if (!job.needsRescan) publish(); };
    const discovery = job.discovery = {
      trackerCount: Array.isArray(torrent.announce) ? torrent.announce.length : 0,
      trackerAnnounces: 0,
      dhtAnnounces: 0,
      noPeerAnnounces: 0,
      lastNoPeerSource: null,
      lastWarning: null
    };
    torrent.on("metadata", () => {
      const selection = selectVideoPayload(torrent, job.media);
      discovery.videoFiles = selection.videoFiles;
      discovery.deselectedFiles = selection.deselectedFiles;
      // WebTorrent's ready event waits for metadata plus store verification.
      // Persist the small .torrent descriptor so later resumes can load metadata
      // locally instead of stalling while waiting for a metadata-extension peer.
      const metadata = torrent.torrentFile;
      if (metadata && metadata.length) {
        const target = path.join(this.torrentMetadataPath, job.id + ".torrent");
        const temporary = target + ".tmp";
        job.metadataPersist = fsp.mkdir(this.torrentMetadataPath, { recursive: true })
          .then(async () => {
            await fsp.writeFile(temporary, Buffer.from(metadata));
            await fsp.rename(temporary, target);
          })
          .catch(error => {
            console.warn("Could not cache torrent metadata for resume:", error.message);
          });
      }
      publishWhenReady();
    });
    torrent.on("trackerAnnounce", () => { discovery.trackerAnnounces += 1; publishWhenReady(); });
    torrent.on("dhtAnnounce", () => { discovery.dhtAnnounces += 1; publishWhenReady(); });
    torrent.on("noPeers", source => {
      discovery.noPeerAnnounces += 1;
      discovery.lastNoPeerSource = safeText(source || "unknown", 24);
      publishWhenReady();
    });
    torrent.on("warning", warning => {
      discovery.lastWarning = safeText(warning?.message || warning || "Unknown discovery warning", 180);
      publishWhenReady();
    });
    torrent.on("wire", () => { if (job.torrent === torrent) { job.phase = "Connected · waiting for data"; publishWhenReady(); } });
    torrent.on("download", () => { if (job.torrent === torrent) job.phase = "Receiving data"; publishWhenReady(); });
    torrent.on("upload", publishWhenReady);
    // WebTorrent emits download events only when pieces arrive. A lightweight heartbeat
    // keeps peer count, speed and the waiting-for-peers state visible even while stalled.
    job.statusTimer = setInterval(() => {
      if (job.torrent !== torrent || !["downloading", "verifying"].includes(job.status)) {
        clearInterval(job.statusTimer);
        job.statusTimer = null;
        return;
      }
      if (job.status === "downloading") {
        job.phase = torrent.ready
          ? (torrent.numPeers > 0 ? (torrent.downloaded > 0 ? "Receiving data" : "Connected · waiting for data") : "Waiting for peers")
          : "Finding peers and metadata";
      }
      this.send("vivid-download-progress", this.snapshot(job));
    }, 2000);
    job.statusTimer.unref?.();
    torrent.on("done", () => {
      if (job.statusTimer) clearInterval(job.statusTimer);
      job.statusTimer = null;
      job.files = [...torrent.files]
        .filter(item => VIDEO_EXTENSIONS.test(item.name) && (item.done === true || Number(item.progress) >= 1))
        .map(item => ({ name: safeText(item.name, 300), path: path.resolve(jobPath, item.path), size: Number(item.length) || 0 }))
        .filter(item => {
          try {
            const stat = fs.statSync(item.path);
            return stat.isFile() && item.size >= 1024 * 1024 && stat.size === item.size;
          } catch { return false; }
        })
        .sort((a, b) => b.size - a.size);
      job.filePath = job.files[0]?.path || null;
      job.status = job.files.length ? "completed" : "failed";
      job.phase = job.status === "completed" ? "Downloaded" : "Could not find a playable video";
      if (!job.filePath) job.error = "The release finished, but no playable video file was found.";
      job.torrent = null;
      publish();
      this.send(job.status === "completed" ? "vivid-download-complete" : "vivid-download-error",
        job.status === "completed" ? { ...this.snapshot(job), filePath: job.filePath } : { id: job.id, message: job.error });
      this.releaseDownloadSlot(job.id);
    });
    torrent.on("error", error => {
      if (job.statusTimer) clearInterval(job.statusTimer);
      job.statusTimer = null;
      if (job.status === "cancelled" || job.status === "paused") return;
      job.progress = Math.max(Number(job.progress) || 0, roundProgress(torrent));
      job.downloaded = Math.max(Number(job.downloaded) || 0, Number(torrent.downloaded) || 0);
      job.total = Math.max(Number(job.total) || 0, Number(torrent.length) || 0);
      job.status = "failed";
      job.needsRescan = job.downloaded > 0;
      job.error = safeText(error?.message || "Download failed", 300);
      job.torrent = null;
      publish();
      this.send("vivid-download-error", { id: job.id, message: job.error });
      void this.persist().catch(saveError => console.warn("Download state save failed:", saveError.message));
      this.releaseDownloadSlot(job.id);
    });
    // A restored torrent may finish verification before the ready listener
    // is attached. Check its current state after all listeners are registered
    // so fast local stores cannot leave Resume stuck in verification.
    if (torrent.ready) handleTorrentReady();
    publish();
    return true;
  }

  snapshot(job) {
    const torrent = job.torrent;
    const fileSize = job.filePath && fs.existsSync(job.filePath) ? fs.statSync(job.filePath).size : 0;
    return {
      id: job.id, title: job.title, media: job.media, status: job.status,
      // WebTorrent's bitfield is rebuilt during rescanFiles after Resume.
      // Keep the last verified percentage visible until that scan completes.
      progress: job.needsRescan || job.status === "verifying"
        ? Math.max(Number(job.progress) || 0, torrent ? roundProgress(torrent) : 0)
        : torrent ? roundProgress(torrent) : job.status === "completed" ? 100 : Number(job.progress) || 0,
      phase: job.phase || null,
      discovery: job.discovery ? {
        trackerCount: job.discovery.trackerCount,
        trackerAnnounces: job.discovery.trackerAnnounces,
        dhtAnnounces: job.discovery.dhtAnnounces,
        noPeerAnnounces: job.discovery.noPeerAnnounces,
        lastNoPeerSource: job.discovery.lastNoPeerSource,
        lastWarning: job.discovery.lastWarning,
        videoFiles: job.discovery.videoFiles || 0,
        deselectedFiles: job.discovery.deselectedFiles || 0,
        dhtEnabled: Boolean(this.client?.dht),
        dhtListening: Boolean(this.client?.dht && this.client.dht.listening)
      } : null,
      engine: job.engineId || "webtorrent",
      speed: torrent?.downloadSpeed || job.nativeStats?.downloadSpeed || 0,
      downloaded: torrent?.downloaded || job.downloaded || 0,
      total: torrent?.length || job.total || fileSize || 0,
      peers: torrent?.numPeers || job.nativeStats?.peers || 0,
      filePath: job.filePath || null,
      files: (job.files || []).map((file, index) => ({ index, name: file.name, size: file.size })),
      error: job.error || null, createdAt: job.createdAt
    };
  }

  playbackPositionKey(id, fileIndex = 0) {
    const index = Number(fileIndex);
    if (!Number.isInteger(index) || index < 0) throw new Error("Invalid video index.");
    return String(id) + ":" + index;
  }

  getPlaybackPosition(id, fileIndex = 0) {
    return this.playbackPositions.get(this.playbackPositionKey(id, fileIndex)) || 0;
  }

  async setPlaybackPosition(id, fileIndex = 0, seconds = 0) {
    const job = this.jobs.get(String(id));
    const value = Number(seconds);
    if (!job || job.status !== "completed" || !Number.isFinite(value) || value < 0) return false;
    this.playbackPositions.set(this.playbackPositionKey(id, fileIndex), Math.floor(value));
    await this.persist();
    return true;
  }

  async clearPlaybackPosition(id, fileIndex = 0) {
    this.playbackPositions.delete(this.playbackPositionKey(id, fileIndex));
    await this.persist();
    return true;
  }

  mediaFile(id, fileIndex = 0) {
    const job = this.jobs.get(String(id));
    if (!job || job.status !== "completed") return null;
    const index = Number(fileIndex);
    if (!Number.isInteger(index) || index < 0) return null;
    const file = (job.files || [])[index] || (index === 0 && job.filePath ? { path: job.filePath } : null);
    if (!file?.path) return null;
    const target = path.resolve(file.path);
    if (!fs.existsSync(target)) return null;
    try {
      // Torrent metadata is persisted locally. Resolve symlinks as well as
      // lexical paths so a damaged/tampered job record cannot expose a file
      // outside that job's own download directory to the media protocol.
      const jobRoot = path.resolve(job.downloadPath || path.join(this.downloadPath, String(id)));
      const realRoot = fs.realpathSync(jobRoot);
      const realTarget = fs.realpathSync(target);
      const relative = path.relative(realRoot, realTarget);
      if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) return null;
      return fs.statSync(realTarget).isFile() ? realTarget : null;
    } catch {
      return null;
    }
  }

  async list() {
    await this.ready;
    return [...this.jobs.values()].map(job => this.snapshot(job));
  }

  async control(id, action) {
    await this.ready;
    const job = this.jobs.get(String(id));
    if (!job) return false;
    if (action === "pause" && job.status === "queued") {
      this.removeQueuedDownload(job.id);
      job.status = "paused";
      job.phase = "Paused in queue";
      await this.persist();
      this.send("vivid-download-progress", this.snapshot(job));
      return true;
    }
    const nativeOrchestrator = ["libtorrent", "aria2"].includes(job.engineId) ? this.ensureNativeOrchestrator() : null;
    if (action === "pause" && nativeOrchestrator?.tasks.has(job.id) && ["downloading", "verifying"].includes(job.status)) {
      const status = await nativeOrchestrator.getStatus(job.id);
      if (status) {
        job.progress = Number.isFinite(Number(status.progress)) ? Math.round(Number(status.progress) * 1000) / 10 : job.progress || 0;
        job.downloaded = Number(status.downloadedBytes) || job.downloaded || 0;
        job.total = Number(status.totalBytes) || job.total || 0;
      }
      await nativeOrchestrator.pause(job.id);
      job.status = "paused";
      job.phase = "Paused";
      job.needsRescan = Number(job.downloaded) > 0;
      await this.persist();
      this.send("vivid-download-progress", this.snapshot(job));
      this.releaseDownloadSlot(job.id);
      return true;
    }
    if (action === "cancel" && nativeOrchestrator?.tasks.has(job.id)) {
      await nativeOrchestrator.cancel(job.id).catch(() => false);
      job.engineHandle = null;
      this.releaseDownloadSlot(job.id);
    }
    if (action === "pause" && ["downloading", "verifying"].includes(job.status) && job.torrent) {
      const torrent = job.torrent;
      if (job.persistTimer) clearTimeout(job.persistTimer);
      job.persistTimer = null;
      if (job.statusTimer) clearInterval(job.statusTimer);
      job.statusTimer = null;
      job.progress = roundProgress(torrent);
      job.downloaded = Number(torrent.downloaded) || 0;
      job.total = Number(torrent.length) || 0;
      job.status = "paused";
      job.phase = "Paused";
      job.needsRescan = true;
      job.torrent = null;
      // Metadata is required to reopen the existing piece store from disk.
      // Finish its atomic cache write before detaching the live torrent.
      if (job.metadataPersist) await job.metadataPersist;
      await new Promise(resolve => torrent.destroy({ destroyStore: false }, resolve));
      await this.persist();
      this.send("vivid-download-progress", this.snapshot(job));
      this.releaseDownloadSlot(job.id);
      return true;
    }
    if (action === "resume" && ["paused", "failed"].includes(job.status)) {
      this.enqueueDownload(job);
      await this.persist();
      return true;
    }
    if (action === "cancel" && ["queued", "downloading", "verifying", "paused", "failed"].includes(job.status)) {
      this.removeQueuedDownload(job.id);
      this.releaseDownloadSlot(job.id);
      job.status = "cancelled";
      job.phase = "Cancelled";
      if (job.statusTimer) clearInterval(job.statusTimer);
      job.statusTimer = null;
      if (job.persistTimer) clearTimeout(job.persistTimer);
      job.persistTimer = null;
      if (job.torrent) {
        const torrent = job.torrent;
        job.torrent = null;
        await new Promise(resolve => torrent.destroy({ destroyStore: true }, resolve));
      }
      // Paused/failed jobs have no live torrent to destroy, so remove their
      // per-job partial folder explicitly. Never target the shared download root.
      const jobPath = path.resolve(job.downloadPath || "");
      if (path.basename(jobPath) === job.id && jobPath !== path.resolve(this.downloadPath)) {
        await fsp.rm(jobPath, { recursive: true, force: true })
          .catch(error => console.warn("Could not remove cancelled download data:", error.message));
      }
      await fsp.rm(path.join(this.torrentMetadataPath, job.id + ".torrent"), { force: true }).catch(() => {});
      this.jobs.delete(job.id);
      await this.persist();
      this.send("vivid-download-progress", { id: job.id, status: "cancelled", removed: true });
      return true;
    }
    if (action === "show" && job.filePath) { this.shell.showItemInFolder(job.filePath); return true; }
    return false;
  }

  async shutdown() {
    this.isShuttingDown = true;
    const nativeOrchestrator = this.nativeOrchestrator;
    if (nativeOrchestrator) {
      for (const job of this.jobs.values()) {
        if (!["libtorrent", "aria2"].includes(job.engineId) || !["downloading", "verifying"].includes(job.status)) continue;
        const status = await nativeOrchestrator.getStatus(job.id).catch(() => null);
        if (status && (!job.needsRescan || Number(status.progress) > 0)) {
          job.progress = Number.isFinite(Number(status.progress)) ? Math.round(Number(status.progress) * 1000) / 10 : job.progress || 0;
          job.downloaded = Number(status.downloadedBytes) || job.downloaded || 0;
          job.total = Number(status.totalBytes) || job.total || 0;
          if (Number(status.progress) > 0) job.needsRescan = false;
        }
        job.status = "paused";
        job.phase = "Paused";
        job.needsRescan = Number(job.downloaded) > 0;
        job.engineHandle = null;
      }
    }
    for (const job of this.jobs.values()) {
      if (job.persistTimer) clearTimeout(job.persistTimer);
      job.persistTimer = null;
      if (job.statusTimer) clearInterval(job.statusTimer);
      job.statusTimer = null;
      if (["downloading", "verifying"].includes(job.status) && job.torrent) {
        job.progress = roundProgress(job.torrent);
        job.downloaded = Number(job.torrent.downloaded) || job.downloaded || 0;
        job.total = Number(job.torrent.length) || job.total || 0;
        job.status = "paused";
        job.phase = "Paused";
        job.needsRescan = job.downloaded > 0;
      }
      job.torrent = null;
    }
    await Promise.allSettled([...this.jobs.values()].map(job => job.metadataPersist).filter(Boolean));
    await this.persist().catch(error => console.warn("Could not persist downloads on exit:", error.message));
    if (nativeOrchestrator) await nativeOrchestrator.shutdown();
    if (this.client && !this.client.destroyed) {
      const client = this.client;
      this.client = null;
      await new Promise(resolve => client.destroy(resolve));
    }
  }
}
module.exports = { DesktopDownloadEngine, FALLBACK_TRACKERS, selectVideoPayload, dedupeSearchRows, filterVerifiedSearchEntries, parseByteSize, rankSearchEntries };
