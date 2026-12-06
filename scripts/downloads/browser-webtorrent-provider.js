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
    return path.split(/[\\\\/]+/).every(part => part && part !== "." && part !== ".." && !part.includes("\\0"));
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
        throw new Error("This browser does not support WebRTC torrent transfers. Try Vivid for Windows or Android.");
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
  anchor.download = safeFilename(file.name, file.name.match(/\\.[a-z0-9]{2,5}$/i)?.[0] || ".mkv");
  anchor.hidden = true;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
}
function waitForTorrent(client, magnet, options, signal, onProgress, media, destination, selectedFileIndex, releaseTitle) {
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
        if (destination.kind === "blob" && selectedFiles.some(file => Number(file.length || file.size || 0) > 512 * 1024 * 1024)) {
          return finish(new Error("This browser cannot safely save a file this large. Try a smaller release."));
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
            if (destination.kind === "file") {
              const writable = await destination.handle.createWritable();
              await file.stream().pipeTo(writable, signal ? { signal } : undefined);
            } else if (destination.kind === "blob") {
              for (const item of selectedFiles) {
                const blob = await item.blob();
                const url = URL.createObjectURL(blob);
                const anchor = document.createElement("a");
                anchor.href = url;
                anchor.download = safeFilename(item.name, item.name.match(/\.[a-z0-9]{2,5}$/i)?.[0] || ".mkv");
                anchor.hidden = true;
                document.body.appendChild(anchor);
                anchor.click();
                anchor.remove();
                setTimeout(() => URL.revokeObjectURL(url), 60_000);
              }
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
    const [WebTorrent, FSAChunkStore] = await Promise.all([
      getWebTorrent(),
      destination.kind === "opfs" ? getFsaChunkStore() : Promise.resolve(null)
    ]);
    const client = torrentClient || (torrentClient = new WebTorrent({
      maxConns: 35,
      uploadLimit: 0,
      dht: false,
      lsd: false,
    }));
    const magnet = makeMagnetTrackers(release?.magnet);
    const outputFolderName = (safeFilename(release?.title || media?.title || "Vivid Cinema", "") + "-" + String(release?.infoHash || release?.infohash || Date.now()).slice(0, 10)).slice(0, 110);
    onProgress({ percent: 0, downloadedBytes: 0, totalBytes: Number(release?.sizeBytes) || 0, peers: 0, status: "connecting" });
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
    return waitForTorrent(client, magnet, options, signal, onProgress, media, destination, release?.fileIdx, release?.title);
  }
});

registerBrowserDownloadProvider(browserWebTorrentProvider);
