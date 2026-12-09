import { registerBrowserDownloadProvider } from "./title-download-discovery.js";

const WEBTORRENT_URL = "https://esm.sh/webtorrent@3.0.21/dist/webtorrent.min.js";
const FSA_STORE_URL = "https://esm.sh/fsa-chunk-store@1.3.0";
const VIDEO_FILE = /\.(?:mp4|m4v|mkv|webm|mov|ogv|avi|ts|m2ts|mpg|mpeg|flv|3gp)$/i;
const TRACKERS = [
  "wss://tracker.openwebtorrent.com",
  "wss://tracker.webtorrent.dev",
  "wss://tracker.novage.com.ua"
];
let clientPromise;
let fsaStorePromise;
let torrentClient = null;

function safeFilename(value, extension = ".mkv") {
  const name = String(value || "Vivid Cinema download")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100) || "Vivid Cinema download";
  return name.toLowerCase().endsWith(extension) ? name : name + extension;
}
function hasSafeTorrentPaths(files) {
  return files.every(file => {
    const path = String(file.path || file.name || "");
    if (!path || path.startsWith("/") || path.startsWith("\\") || /^[a-z]:/i.test(path)) return false;
    return path.split(/[\\\\/]+/).every(part => part && part !== "." && part !== ".." && !part.includes("\0"));
  });
}
function isVideo(file) {
  const name = String(file?.name || file?.path || "").split(/[\\\\/]/).pop() || "";
  if (/(?:^|[ ._-])(?:sample|trailer|preview|proof)(?:[ ._-]|$)/i.test(name)) return false;
  return VIDEO_FILE.test(name);
}
function makeMagnetTrackers(magnet) {
  let result = String(magnet || "").trim();
  if (!/^magnet:\?/i.test(result)) throw new Error("This release does not contain a valid magnet link.");
  for (const tracker of TRACKERS) {
    if (!result.toLowerCase().includes(encodeURIComponent(tracker).toLowerCase())) {
      result += "&tr=" + encodeURIComponent(tracker);
    }
  }
  return result;
}
async function getWebTorrent() {
  if (!clientPromise) {
    clientPromise = import(WEBTORRENT_URL).then(module => {
      const WebTorrent = module.default || module.WebTorrent || module;
      if (typeof WebTorrent !== "function" || WebTorrent.WEBRTC_SUPPORT !== true) {
        throw new Error("This browser can't start this download. Try a different browser.");
      }
      return WebTorrent;
    }).catch(error => {
      clientPromise = null;
      throw error;
    });
  }
  return clientPromise;
}
async function getFsaChunkStore() {
  if (!fsaStorePromise) {
    fsaStorePromise = import(FSA_STORE_URL).then(module => {
      const FSAChunkStore = module.default || module;
      if (typeof FSAChunkStore !== "function") throw new Error("The browser file-system store could not be loaded.");
      return FSAChunkStore;
    }).catch(error => {
      fsaStorePromise = null;
      throw error;
    });
  }
  return fsaStorePromise;
}
async function requestDestination() {
  // Keep torrent data in the browser's private origin storage. The finished
  // File is then handed to the browser download manager using its default
  // Downloads destination; no folder picker or storage permission is needed.
  if (typeof navigator.storage?.getDirectory === "function") {
    try {
      const handle = await navigator.storage.getDirectory();
      try { await navigator.storage.persist?.(); } catch {}
      return { kind: "opfs", handle };
    } catch {}
  }
  return { kind: "blob" };
}
async function getStoredFile(rootDir, storeName, relativePath) {
  const parts = String(relativePath || "").split(/[\\/]+/).filter(Boolean);
  if (!parts.length || parts.some(part => part === "." || part === "..")) {
    throw new Error("The selected file could not be prepared.");
  }
  let directory = await rootDir.getDirectoryHandle(storeName);
  for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part);
  const handle = await directory.getFileHandle(parts.at(-1));
  return handle.getFile();
}
function sendToBrowserDownloads(file) {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = safeFilename(file.name, file.name.match(/\.[a-z0-9]{2,5}$/i)?.[0] || ".mkv");
  anchor.hidden = true;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60 * 60_000);
}
let fflatePromise;
async function getFflate() {
  if (!fflatePromise) fflatePromise = import("https://esm.sh/fflate@0.8.2?bundle");
  return fflatePromise;
}
async function saveSeasonPackZip(destination, storeName, selectedFiles, media, totalBytes, onProgress, signal) {
  if (destination.kind !== "opfs" && totalBytes > 512 * 1024 * 1024) {
    throw new Error("This season pack is too large for this browser to save. Download episodes individually.");
  }
  const { Zip, ZipPassThrough } = await getFflate();
  const filename = safeFilename(String(media?.title || "Vivid Cinema") + " Season " + media?.season, ".zip");
  const folder = destination.kind === "opfs"
    ? await destination.handle.getDirectoryHandle("vivid-downloads", { create: true })
    : null;
  const outputHandle = folder
    ? await folder.getFileHandle(filename + "-" + Date.now(), { create: true })
    : null;
  const writable = outputHandle ? await outputHandle.createWritable() : null;
  const chunks = [];
  let writeChain = Promise.resolve();
  let resolveFinished, rejectFinished;
  const finished = new Promise((resolve, reject) => { resolveFinished = resolve; rejectFinished = reject; });
  let written = 0;
  const zip = new Zip((error, data, final) => {
    if (error) { rejectFinished(error); return; }
    if (!writable) chunks.push(data);
    else {
      writeChain = writeChain.then(() => writable.write(data)).then(() => {
        written += data.byteLength;
        onProgress({ percent: totalBytes ? Math.min(99, written / totalBytes * 100) : 0, downloadedBytes: written, totalBytes, status: "packing" });
      }).catch(rejectFinished);
    }
    if (final) {
      if (writable) writeChain.then(resolveFinished, rejectFinished);
      else resolveFinished();
    }
  });
  try {
    for (let index = 0; index < selectedFiles.length; index++) {
      if (signal?.aborted) throw new DOMException("Download cancelled.", "AbortError");
      const item = selectedFiles[index];
      const storedFile = destination.kind === "opfs"
        ? await getStoredFile(destination.handle, storeName, item.path || item.name)
        : await item.blob();
      const extension = String(item.name || "").match(/\.[a-z0-9]{2,5}$/i)?.[0] || ".mkv";
      const entryName = String(index + 1).padStart(2, "0") + " - " + safeFilename(item.name, extension);
      const entry = new ZipPassThrough(entryName);
      zip.add(entry);
      const reader = storedFile.stream().getReader();
      while (true) {
        if (signal?.aborted) throw new DOMException("Download cancelled.", "AbortError");
        const { done, value } = await reader.read();
        if (done) break;
        entry.push(value, false);
      }
      entry.push(new Uint8Array(0), true);
    }
    zip.end();
    await finished;
    await writeChain;
    let zipFile;
    if (outputHandle) {
      await writable.close();
      const storedZip = await outputHandle.getFile();
      zipFile = new File([storedZip], filename, { type: "application/zip" });
      setTimeout(async () => {
        try { await folder.removeEntry(outputHandle.name); } catch {}
      }, 60 * 60_000);
    } else {
      zipFile = new File(chunks, filename, { type: "application/zip" });
    }
    sendToBrowserDownloads(zipFile);
    onProgress({ percent: 100, downloadedBytes: totalBytes, totalBytes, status: "complete" });
    return { files: selectedFiles.length, bytes: totalBytes, transport: "webtorrent-season-zip" };
  } catch (error) {
    try { await writable?.abort(); } catch {}
    if (folder && outputHandle) {
      try { await folder.removeEntry(outputHandle.name); } catch {}
    }
    throw error;
  }
}
async function bridgeRequest(action, payload, signal) {
  let healthTimer = null;
  let healthController = null;
  let requestSignal = signal;
  if (action === "health") {
    healthController = new AbortController();
    healthTimer = setTimeout(() => healthController.abort(), 4000);
    if (signal?.aborted) healthController.abort();
    else signal?.addEventListener("abort", () => healthController.abort(), { once: true });
    requestSignal = healthController.signal;
  }
  let response;
  try {
    response = await fetch("/api/downloads/bridge", action === "health" ? {
      method: "GET", cache: "no-store", signal: requestSignal
    } : {
      method: "POST", headers: { "Content-Type": "application/json", Accept: action === "inspect" ? "application/json" : "*/*" },
      cache: "no-store", signal: requestSignal, body: JSON.stringify({ ...payload, action })
    });
  } finally {
    if (healthTimer) clearTimeout(healthTimer);
  }
  if (action === "health") return response.ok ? response.json() : { available: false };
  if (!response.ok) {
    let message = "The enhanced download source is unavailable.";
    try { message = (await response.json())?.error || message; } catch {}
    throw new Error(message);
  }
  return response;
}
function bridgeVideoFiles(files) {
  return (Array.isArray(files) ? files : []).filter(file => isVideo(file));
}
function selectBridgeFiles(files, media, release) {
  const videos = bridgeVideoFiles(files);
  const mode = media?.season != null && media?.episode == null ? "season" : media?.episode != null ? "episode" : "movie";
  if (mode === "season") return videos;
  const hasFileIndex = release?.fileIdx !== null && release?.fileIdx !== undefined && release?.fileIdx !== "";
  const index = hasFileIndex ? Number(release.fileIdx) : -1;
  if (Number.isInteger(index) && index >= 0) {
    const match = videos.find(file => Number(file.index) === index);
    if (match) return [match];
  }
  if (mode === "episode") {
    const season = Number(media.season), episode = Number(media.episode);
    const marker = new RegExp("(?:\\bS0?" + season + "E0?" + episode + "\\b|\\b" + season + "x0?" + episode + "\\b|\\bseason[ ._-]*0?" + season + "[ ._-]*episode[ ._-]*0?" + episode + "\\b)", "i");
    const match = videos.find(file => marker.test(file.name) || marker.test(file.path));
    if (match) return [match];
    if (media?.isAnime && (season <= 1 || new RegExp("\\bS0?" + season + "\\b", "i").test(String(release?.title || "")))) {
      const animeMarker = new RegExp("(?:^|[ ._-])0?" + episode + "(?:[ ._-]|$)|\\b(?:episode|ep)[ ._-]*0?" + episode + "\\b", "i");
      const animeMatch = videos.find(file => animeMarker.test(file.name));
      if (animeMatch) return [animeMatch];
    }
    return [];
  }
  const largest = [...videos].sort((a, b) => Number(b.length || 0) - Number(a.length || 0))[0];
  return largest ? [largest] : [];
}
async function saveBridgeSeasonResponse(response, destination, media, selected, onProgress, signal) {
  const total = selected.reduce((sum, file) => sum + Number(file.length || 0), 0);
  if (!total) throw new Error("The selected season files are empty.");
  if (destination.kind !== "opfs" && total > 512 * 1024 * 1024) {
    throw new Error("This season pack is too large for this browser to save. Download episodes individually.");
  }
  if (!response.body) throw new Error("The season download stream could not be opened.");
  const storeName = "vivid-season-source-" + Date.now();
  const sourceFolder = destination.kind === "opfs"
    ? await destination.handle.getDirectoryHandle(storeName, { create: true })
    : null;
  const writers = [];
  const memoryParts = [];
  const zipItems = selected.map((file, index) => {
    const extension = file.name.match(/\.[a-z0-9]{2,5}$/i)?.[0] || ".mkv";
    const name = String(index + 1).padStart(2, "0") + "-" + safeFilename(file.name, extension);
    memoryParts.push([]);
    return { ...file, name, path: name, blob: () => new Blob(memoryParts[index]) };
  });
  let reader;
  let fileIndex = 0;
  let fileOffset = 0;
  let received = 0;
  try {
    if (sourceFolder) {
      for (const item of zipItems) {
        const handle = await sourceFolder.getFileHandle(item.path, { create: true });
        writers.push(await handle.createWritable());
      }
    }
    reader = response.body.getReader();
    while (true) {
      if (signal?.aborted) throw new DOMException("Download cancelled.", "AbortError");
      const { done, value } = await reader.read();
      if (done) break;
      let offset = 0;
      while (offset < value.byteLength) {
        const current = zipItems[fileIndex];
        if (!current) throw new Error("The transfer returned more data than the selected files require.");
        const remaining = Number(current.length || 0) - fileOffset;
        const take = Math.min(remaining, value.byteLength - offset);
        const chunk = value.subarray(offset, offset + take);
        if (writers[fileIndex]) await writers[fileIndex].write(chunk);
        else memoryParts[fileIndex].push(chunk.slice());
        offset += take;
        fileOffset += take;
        received += take;
        if (fileOffset >= Number(current.length || 0)) {
          if (writers[fileIndex]) {
            await writers[fileIndex].close();
            writers[fileIndex] = null;
          }
          fileIndex += 1;
          fileOffset = 0;
        }
      }
      onProgress({
        percent: total ? Math.min(99, received / total * 100) : 0,
        downloadedBytes: received, totalBytes: total, speed: 0, status: "downloading"
      });
    }
    if (received !== total || fileIndex !== zipItems.length) {
      throw new Error("The season transfer ended before every selected episode was received.");
    }
    const result = await saveSeasonPackZip(destination, storeName, zipItems, media, total, onProgress, signal);
    if (sourceFolder) {
      try { await destination.handle.removeEntry(storeName, { recursive: true }); } catch {}
    }
    return { ...result, files: selected.length, bytes: received, transport: "durabletorrent-season-zip" };
  } catch (error) {
    try { await reader?.cancel(); } catch {}
    for (const writer of writers) {
      try { await writer?.abort(); } catch {}
    }
    if (sourceFolder) {
      try { await destination.handle.removeEntry(storeName, { recursive: true }); } catch {}
    }
    throw error;
  }
}
async function saveBridgeResponse(response, destination, media, selected, onProgress, signal) {
  const isZip = (response.headers.get("Content-Type") || "").toLowerCase().includes("application/zip");
  if (selected.length > 1 && !isZip) {
    return saveBridgeSeasonResponse(response, destination, media, selected, onProgress, signal);
  }
  const total = Number(response.headers.get("Content-Length")) || selected.reduce((sum, file) => sum + Number(file.length || 0), 0);
  const extension = isZip ? ".zip" : (selected[0]?.name.match(/\.[a-z0-9]{2,5}$/i)?.[0] || ".mkv");
  const base = selected.length > 1
    ? String(media?.title || "Vivid Cinema") + " Season " + media?.season
    : String(media?.title || selected[0]?.name || "Vivid Cinema");
  const filename = safeFilename(base, extension);
  let fileHandle = null;
  let writable = null;
  let blobParts = [];
  let received = 0;
  try {
    if (destination.kind === "opfs") {
      const folder = await destination.handle.getDirectoryHandle("vivid-downloads", { create: true });
      fileHandle = await folder.getFileHandle(filename.replace(/[^a-z0-9._ -]/gi, "_") + "-" + Date.now(), { create: true });
      writable = await fileHandle.createWritable();
    } else if (total > 512 * 1024 * 1024) {
      throw new Error("This browser cannot safely save a download of this size.");
    }
    if (!response.body) throw new Error("The download stream could not be opened.");
    const reader = response.body.getReader();
    while (true) {
      if (signal?.aborted) throw new DOMException("Download cancelled.", "AbortError");
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (writable) await writable.write(value);
      else blobParts.push(value);
      onProgress({ percent: total ? Math.min(99, received / total * 100) : 0, downloadedBytes: received, totalBytes: total, speed: 0, status: "downloading" });
    }
    if (total && !isZip && received !== total) throw new Error("The download ended before the selected file was complete.");
    if (writable) {
      await writable.close();
      writable = null;
      const stored = await fileHandle.getFile();
      const named = new File([stored], filename, { type: isZip ? "application/zip" : "application/octet-stream" });
      sendToBrowserDownloads(named);
      setTimeout(async () => {
        try {
          const folder = await destination.handle.getDirectoryHandle("vivid-downloads");
          await folder.removeEntry(fileHandle.name);
        } catch {}
      }, 60 * 60_000);
    } else {
      sendToBrowserDownloads(new File(blobParts, filename, { type: isZip ? "application/zip" : "application/octet-stream" }));
      blobParts = [];
    }
    onProgress({ percent: 100, downloadedBytes: received, totalBytes: received, status: "complete" });
    return { files: selected.length, bytes: received, transport: "hybrid-bridge" };
  } catch (error) {
    try { await writable?.abort(); } catch {}
    if (fileHandle && destination.kind === "opfs") {
      try {
        const folder = await destination.handle.getDirectoryHandle("vivid-downloads");
        await folder.removeEntry(fileHandle.name);
      } catch {}
    }
    throw error;
  }
}
function abortableDelay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Download cancelled.", "AbortError"));
    const timer = setTimeout(done, ms);
    function done() { signal?.removeEventListener("abort", abort); resolve(); }
    function abort() { clearTimeout(timer); signal?.removeEventListener("abort", abort); reject(new DOMException("Download cancelled.", "AbortError")); }
    signal?.addEventListener("abort", abort, { once: true });
  });
}
async function waitForDurableTask(taskId, totalBytes, onProgress, signal) {
  const startedAt = Date.now();
  let lastProgressAt = startedAt;
  let lastSampleAt = startedAt;
  let lastVerified = 0;
  let currentSpeed = 0;
  const deadline = startedAt + 6 * 60 * 60_000;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new DOMException("Download cancelled.", "AbortError");
    const response = await bridgeRequest("status", { taskId }, signal);
    const task = await response.json();
    if (task.status === "completed") return task;
    if (task.status === "failed" || task.status === "paused") {
      throw new Error(task.lastError || "The transfer could not be completed. Try another release.");
    }
    const wanted = Number(task.wantedBytes || task.outputBytes || totalBytes || 0);
    const received = Number(task.verifiedBytes || task.downloadedBytes || 0);
    const peers = Number(task.peerCount || 0);
    const now = Date.now();
    if (received > lastVerified) {
      currentSpeed = (received - lastVerified) / Math.max(0.1, (now - lastSampleAt) / 1000);
      lastVerified = received;
      lastSampleAt = now;
      lastProgressAt = now;
    } else if (now - lastSampleAt > 10_000) {
      currentSpeed = 0;
    }
    if (received === 0 && now - startedAt > 90_000) {
      const peerErrors = Array.isArray(task.peerErrors) ? task.peerErrors.filter(Boolean).slice(0, 2) : [];
      const trackerErrors = Array.isArray(task.trackerErrors) ? task.trackerErrors.filter(Boolean).slice(0, 2) : [];
      const detail = task.lastError || peerErrors.join("; ") || trackerErrors.join("; ");
      throw new Error(detail
        ? "DurableTorrent could not start this transfer: " + detail
        : "DurableTorrent discovered " + peers + " tracker peers but none delivered a verified piece within 90 seconds. This release may require unsupported peer discovery or unreachable peers.");
    }
    if (now - lastProgressAt > 3 * 60_000) {
      const detail = task.lastError || "No new verified pieces have arrived.";
      throw new Error("DurableTorrent stalled: " + detail);
    }
    onProgress({
      percent: wanted ? Math.min(99, received / wanted * 100) : 0,
      downloadedBytes: received, totalBytes: wanted || totalBytes,
      peers, speed: currentSpeed,
      status: task.status === "finalizing" ? "preparing" : "downloading"
    });
    await abortableDelay(5000, signal);
  }
  throw new Error("This transfer is taking too long. Try another release.");
}
async function downloadViaBridge(release, media, destination, onProgress, signal) {
  const payload = { magnet: release?.magnet, title: release?.title || media?.title || "Vivid Cinema" };
  const inspected = await bridgeRequest("inspect", payload, signal);
  const details = await inspected.json();
  const selected = selectBridgeFiles(details.files, media, release);
  if (!selected.length) throw new Error("This release doesn't contain the selected video.");
  const selectedBytes = selected.reduce((sum, file) => sum + Number(file.length || 0), 0);
  if (destination.kind === "opfs") {
    const estimate = await navigator.storage.estimate?.();
    const free = Number(estimate?.quota || 0) - Number(estimate?.usage || 0);
    if (free > 0 && selectedBytes > free * 0.9) throw new Error("There isn't enough free browser storage for this download. Choose a smaller release.");
  }
  onProgress({ percent: 0, downloadedBytes: 0, totalBytes: selectedBytes, status: "connecting" });
  let taskId = "";
  try {
    let response = await bridgeRequest("download", {
      ...payload,
      fileIndexes: selected.map(file => file.index),
      filename: selected.length > 1 ? String(media?.title || "Vivid Cinema") + " Season " + media.season : selected[0].name
    }, signal);
    if ((response.headers.get("Content-Type") || "").includes("application/json")) {
      const job = await response.json();
      if (!job?.async || !/^[a-f0-9]{40}$/i.test(String(job.taskId || ""))) {
        throw new Error(job?.error || "The transfer service did not start the download.");
      }
      taskId = job.taskId;
      try {
        await waitForDurableTask(taskId, selectedBytes, onProgress, signal);
      } catch (transferError) {
        await bridgeRequest("delete", { taskId }).catch(() => {});
        taskId = "";
        throw transferError;
      }
      response = await bridgeRequest("fetch", { taskId }, signal);
      const result = await saveBridgeResponse(response, destination, media, selected, onProgress, signal);
      await bridgeRequest("delete", { taskId }).catch(() => {});
      return { ...result, transport: selected.length > 1 ? "durabletorrent-season-zip" : "durabletorrent" };
    }
    return saveBridgeResponse(response, destination, media, selected, onProgress, signal);
  } catch (error) {
    if (taskId) await bridgeRequest("delete", { taskId }).catch(() => {});
    throw error;
  }
}
function safeWebSeed(value) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname || url.hostname === "localhost" || url.hostname.endsWith(".local") || url.hostname.startsWith("[")) return "";
    if (/^(?:127\.|10\.|192\.168\.|169\.254\.)/.test(url.hostname) || /^172\.(?:1[6-9]|2\d|3[01])\./.test(url.hostname)) return "";
    return url.href;
  } catch { return ""; }
}
function webSeedsFor(release) {
  const values = Array.isArray(release?.webSeeds) ? [...release.webSeeds] : [];
  let magnetSeeds = new Set();
  try {
    const magnet = new URLSearchParams(String(release?.magnet || "").split("?")[1] || "");
    magnetSeeds = new Set(magnet.getAll("ws").map(safeWebSeed).filter(Boolean));
  } catch {}
  return [...new Set(values.map(safeWebSeed).filter(value => value && !magnetSeeds.has(value)))].slice(0, 8);
}
function waitForTorrent(client, magnet, options, signal, onProgress, media, destination, selectedFileIndex, releaseTitle, release) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let torrent = null;
    let metadataTimer = null;
    let peerTimer = null;
    let selectedFiles = [];
    let lastActivityAt = Date.now();
    let lastDownloaded = 0;
    const finish = async (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(metadataTimer);
      clearInterval(peerTimer);
      signal?.removeEventListener("abort", onAbort);
      if (torrent) {
        // Preserve successful OPFS files long enough for the browser download
        // manager to consume their object URLs. Failed transfers are discarded.
        try { await torrent.destroy({ destroyStore: Boolean(error) }); } catch {}
      }
      if (!error && destination.kind === "opfs" && options.storeName) {
        setTimeout(() => destination.handle.removeEntry(options.storeName, { recursive: true }).catch(() => {}), 60 * 60_000);
      }
      if (error) reject(error);
      else resolve(value);
    };
    const onAbort = () => finish(new DOMException("Download cancelled.", "AbortError"));
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      torrent = client.add(magnet, options);
      torrent.on("error", error => finish(error));
      torrent.on("warning", error => {
        if (error) onProgress({ warning: String(error.message || error) });
      });
      metadataTimer = setTimeout(() => finish(new Error("The torrent did not provide metadata in time. Try another release.")), 90_000);
      torrent.on("ready", async () => {
        clearTimeout(metadataTimer);
        lastActivityAt = Date.now();
        lastDownloaded = Number(torrent.downloaded || 0);
        if (!hasSafeTorrentPaths(torrent.files)) return finish(new Error("This torrent contains an unsafe file path and cannot be saved."));
        for (const webSeed of webSeedsFor(release)) {
          try { torrent.addWebSeed(webSeed); } catch (error) { onProgress({ warning: "A web source could not be added." }); }
        }
        const videos = torrent.files.filter(isVideo);
        if (!videos.length) return finish(new Error("This torrent does not contain a supported video file."));
        const mode = media?.season != null && media?.episode == null ? "season" : media?.episode != null ? "episode" : "movie";
        if (mode === "season") {
          if (videos.length === 1 && /\bs\d{1,2}e\d{1,3}\b|\b\d{1,2}x\d{1,3}\b/i.test(videos[0].name)) {
            return finish(new Error("This release contains an individual episode, not a complete season pack."));
          }
          selectedFiles = videos;
        } else {
          const hasFileIndex = selectedFileIndex !== null && selectedFileIndex !== undefined && selectedFileIndex !== "";
          const fileIndex = hasFileIndex ? Number(selectedFileIndex) : -1;
          let selected = Number.isInteger(fileIndex) && fileIndex >= 0 ? torrent.files[fileIndex] : null;
          if (!selected || !isVideo(selected)) {
            const season = Number(media?.season);
            const episode = Number(media?.episode);
            const marker = mode === "episode"
              ? new RegExp("(?:\\bS0?" + season + "E0?" + episode + "\\b|\\b" + season + "x0?" + episode + "\\b|\\bseason[ ._-]*0?" + season + "[ ._-]*episode[ ._-]*0?" + episode + "\\b)", "i")
              : null;
            const releaseHasSelectedSeason = mode === "episode" && new RegExp(
              "\\b(?:season[ ._-]*0?" + season + "|s0?" + season + "(?:e\\d{1,3})?|part[ ._-]*0?" + season + ")\\b",
              "i"
            ).test(String(releaseTitle || ""));
            const animeEpisodeMarker = mode === "episode" && media?.isAnime && (season <= 1 || releaseHasSelectedSeason)
              ? new RegExp("(?:^|[ ._-])0?" + episode + "(?:[ ._-]|$)|\\b(?:episode|ep)[ ._-]*0?" + episode + "\\b", "i")
              : null;
            const markerMatch = marker ? videos.find(file => marker.test(file.name)) : null;
            const animeMatch = animeEpisodeMarker ? videos.find(file => animeEpisodeMarker.test(file.name)) : null;
            const largestVideo = [...videos].sort((a, b) => Number(b.length || b.size || 0) - Number(a.length || a.size || 0))[0];
            selected = markerMatch || animeMatch || (videos.length === 1 || mode === "movie" ? largestVideo : null);
          }
          selectedFiles = selected ? [selected] : [];
        }
        if (!selectedFiles.length) return finish(new Error(mode === "episode" ? "This torrent does not identify the selected episode. Choose a release with matching episode filenames." : "The selected release has no matching video file."));
        const selectedBytes = selectedFiles.reduce((sum, file) => sum + Number(file.length || file.size || 0), 0);
        if (destination.kind === "blob" && selectedBytes > 512 * 1024 * 1024) {
          return finish(new Error(mode === "season"
            ? "This season pack is too large for this browser to save. Download episodes individually."
            : "This download is too large for this browser to save safely. Try a smaller version."));
        }
        if (destination.kind === "opfs") {
          const estimate = await navigator.storage.estimate?.();
          const free = Number(estimate?.quota || 0) - Number(estimate?.usage || 0);
          const selectedBytes = selectedFiles.reduce((sum, file) => sum + Number(file.length || file.size || 0), 0);
          if (free > 0 && selectedBytes > free * 0.9) {
            return finish(new Error("There isn't enough free browser storage for this download. Choose a smaller release."));
          }
        }
        torrent.files.forEach(file => file.deselect());
        selectedFiles.forEach(file => file.select());
        const completedFiles = new Set();
        const totalBytes = selectedFiles.reduce((sum, file) => sum + Number(file.length || file.size || 0), 0);
        const report = () => {
          const downloadedBytes = selectedFiles.reduce((sum, file) => sum + Number(file.downloaded || 0), 0);
          const percent = totalBytes > 0 ? Math.min(100, downloadedBytes / totalBytes * 100) : 0;
          onProgress({
            percent,
            downloadedBytes,
            totalBytes,
            speed: Number(torrent.downloadSpeed || 0),
            peers: Number(torrent.numPeers || 0),
            status: "downloading"
          });
        };
        torrent.on("download", report);
        const completeFile = async file => {
          if (completedFiles.has(file)) return;
          completedFiles.add(file);
          if (completedFiles.size !== selectedFiles.length) return;
          try {
            if (destination.kind === "opfs") {
              if (mode === "season" && selectedFiles.length > 1) {
                await saveSeasonPackZip(destination, options.storeName, selectedFiles, media, totalBytes, onProgress, signal);
              } else {
                const storedFile = await getStoredFile(destination.handle, options.storeName, selectedFiles[0].path || selectedFiles[0].name);
                sendToBrowserDownloads(storedFile);
              }
            } else if (mode === "season" && selectedFiles.length > 1) {
              await saveSeasonPackZip(destination, options.storeName, selectedFiles, media, totalBytes, onProgress, signal);
            } else {
              sendToBrowserDownloads(await selectedFiles[0].blob());
            }
            report();
            onProgress({ percent: 100, downloadedBytes: totalBytes, totalBytes, status: "complete" });
            await finish(null, { files: selectedFiles.length, bytes: totalBytes });
          } catch (error) {
            finish(error);
          }
        };
        selectedFiles.forEach(file => {
          file.on("done", () => completeFile(file));
          if (file.done) void completeFile(file);
        });
        peerTimer = setInterval(() => {
          report();
          const downloaded = Number(torrent.downloaded || 0);
          if (downloaded > lastDownloaded) {
            lastDownloaded = downloaded;
            lastActivityAt = Date.now();
          }
          if (Date.now() - lastActivityAt > 30_000) {
            finish(new Error("This release isn't available to download right now. Please try another version."));
          }
        }, 2000);
        report();
      });
    } catch (error) {
      finish(error);
    }
  });
}

let lastSearchDiagnostics = [];
let lastSearchMessage = "";

export const browserWebTorrentProvider = Object.freeze({
  get lastSearchDiagnostics() { return lastSearchDiagnostics; },
  get lastSearchMessage() { return lastSearchMessage; },
  async search({ query, media, mode = "title", season = null, episode = null, imdbId = "", isAnime = false, signal } = {}) {
    const response = await fetch("/api/downloads/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      cache: "no-store",
      signal,
      body: JSON.stringify({
        title: media?.title || query,
        originalTitle: media?.originalTitle || "",
        year: media?.year || "",
        mediaType: media?.media_type || "movie",
        mode,
        season,
        episode,
        imdbId,
        isAnime
      })
    });
    let payload;
    try { payload = await response.json(); } catch { throw new Error("The download search service returned an invalid response."); }
    if (!response.ok) throw new Error(payload?.error || "Download search is temporarily unavailable.");
    lastSearchDiagnostics = Array.isArray(payload?.providers) ? payload.providers : [];
    lastSearchMessage = String(payload?.message || "");
    return Array.isArray(payload?.releases) ? payload.releases : [];
  },
  async start(release, media, { onProgress = () => {}, signal } = {}) {
    const destination = await requestDestination();

    // Prefer the Cloudflare-native DurableTorrent service. It supports HTTP(S)
    // tracker discovery and outbound TCP peers, but cannot use DHT/UDP or
    // WebRTC-only peers. Some public magnets expose peers only through WebRTC
    // trackers, so retain a real browser WebTorrent fallback for those releases.
    try {
      const bridge = await bridgeRequest("health", null, signal);
      if (bridge?.available && Number(bridge.capacity) > 0) {
        try {
          return await downloadViaBridge(release, media, destination, onProgress, signal);
        } catch (error) {
          if (signal?.aborted || error?.name === "AbortError") throw error;
          console.warn("Vivid DurableTorrent transfer unavailable; trying browser WebRTC peers:", error);
          onProgress({
            percent: 0,
            downloadedBytes: 0,
            totalBytes: Number(release?.sizeBytes) || 0,
            status: "connecting",
            warning: "Cloudflare could not reach a compatible torrent peer. Trying browser WebRTC peers."
          });
        }
      }
    } catch (error) {
      if (signal?.aborted || error?.name === "AbortError") throw error;
      console.warn("Vivid Cloudflare download service unavailable; trying browser WebRTC peers:", error);
    }

    const [WebTorrent, FSAChunkStore] = await Promise.all([
      getWebTorrent(),
      destination.kind === "opfs" ? getFsaChunkStore() : Promise.resolve(null)
    ]);
    const client = torrentClient || (torrentClient = new WebTorrent({
      maxConns: 35,
      uploadLimit: 0,
      dht: false,
      lsd: false
    }));
    const magnet = makeMagnetTrackers(release?.magnet);
    const outputFolderName = (safeFilename(
      release?.title || media?.title || "Vivid Cinema",
      ""
    ) + "-" + String(release?.infoHash || release?.infohash || Date.now()).slice(0, 10)).slice(0, 110);
    onProgress({
      percent: 0,
      downloadedBytes: 0,
      totalBytes: Number(release?.sizeBytes) || 0,
      peers: 0,
      status: "connecting"
    });
    const options = {
      announce: TRACKERS,
      deselect: true,
      strategy: "sequential",
      destroyStoreOnDestroy: false,
      ...(destination.kind === "opfs" ? {
        storeName: outputFolderName,
        store: (chunkLength, storeOpts) => FSAChunkStore(chunkLength, {
          ...storeOpts,
          name: outputFolderName,
          rootDir: destination.handle
        })
      } : {})
    };
    return waitForTorrent(
      client, magnet, options, signal, onProgress, media, destination,
      release?.fileIdx, release?.title, release
    );
  }
});

registerBrowserDownloadProvider(browserWebTorrentProvider);
