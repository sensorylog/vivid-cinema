import http from "node:http";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { timingSafeEqual } from "node:crypto";
import WebTorrent from "webtorrent";
import archiver from "archiver";

const PORT = Number(process.env.PORT || 8787);
const TOKEN = String(process.env.VIVID_DOWNLOAD_BRIDGE_TOKEN || "");
const MAX_BODY = 20_000;
const MAX_JOBS = Math.max(1, Math.min(8, Number(process.env.MAX_TORRENT_JOBS) || 4));
const MAX_SELECTED_BYTES = Math.max(1, Number(process.env.MAX_SELECTED_BYTES) || 50 * 1024 * 1024 * 1024);
const MAX_ACTIVE_STREAMS = Math.max(1, Math.min(16, Number(process.env.MAX_ACTIVE_STREAMS) || 2));
const IDLE_TTL = 20 * 60_000;
const VIDEO = /\.(?:mp4|m4v|mkv|webm|mov|ogv|avi|ts|m2ts|mpg|mpeg|flv|3gp)$/i;
const TRUSTED_TRACKERS = [
  "wss://tracker.openwebtorrent.com",
  "wss://tracker.webtorrent.dev",
  "wss://tracker.novage.com.ua",
  "udp://tracker.opentrackr.org:1337/announce"
];
const torrents = new Map();
const clientWindows = new Map();
let activeStreams = 0;
const torrentPort = Math.max(1, Math.min(65535, Number(process.env.TORRENT_PORT) || 6881));
const dhtPort = Math.max(1, Math.min(65535, Number(process.env.DHT_PORT) || 6881));
const client = new WebTorrent({
  maxConns: 60,
  uploadLimit: 0,
  dht: true,
  dhtPort,
  torrentPort,
  lsd: true,
  natUpnp: false,
  natPmp: false
});

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(body));
}
function safeName(value, fallback = "Vivid-Cinema-download") {
  const name = String(value || fallback).replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 150);
  return name || fallback;
}
function infoHash(magnet) {
  if (typeof magnet !== "string" || !/^magnet:\?/i.test(magnet)) return "";
  const match = /(?:^|[&?])xt=urn:btih:([a-f0-9]{40}|[a-z2-7]{32})(?:&|$)/i.exec(magnet.slice(magnet.indexOf("?")));
  return match?.[1]?.toLowerCase() || "";
}
function sanitizeMagnet(magnet) {
  const hash = infoHash(magnet);
  if (!hash) throw new Error("Invalid torrent identifier.");
  const parsed = new URL(magnet);
  const params = new URLSearchParams();
  params.set("xt", "urn:btih:" + hash);
  const displayName = parsed.searchParams.get("dn");
  if (displayName) params.set("dn", safeName(displayName).slice(0, 160));
  const supplied = parsed.searchParams.getAll("tr").filter(value => TRUSTED_TRACKERS.includes(value));
  for (const tracker of [...new Set([...supplied, ...TRUSTED_TRACKERS])]) params.append("tr", tracker);
  return "magnet:?" + params.toString();
}
function takeClientLimit(ip, action) {
  const now = Date.now();
  const limit = action === "download" ? 5 : 20;
  const current = clientWindows.get(ip);
  if (current && now - current.startedAt < 60_000 && current.count >= limit) return false;
  clientWindows.set(ip, current && now - current.startedAt < 60_000
    ? { startedAt: current.startedAt, count: current.count + 1 }
    : { startedAt: now, count: 1 });
  if (clientWindows.size > 5000) {
    for (const [key, value] of clientWindows) if (now - value.startedAt > 60_000) clientWindows.delete(key);
  }
  return true;
}
function authorized(req) {
  if (!TOKEN) return false;
  const supplied = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(supplied), b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}
async function readBody(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk.toString("utf8");
    if (raw.length > MAX_BODY) throw new Error("Request too large.");
  }
  return JSON.parse(raw || "{}");
}
function hasSafeTorrentPaths(torrent) {
  return torrent.files.every(file => {
    const value = String(file.path || file.name || "");
    if (!value || value.charAt(0) === "/" || value.charAt(0) === "\\" || /^[a-z]:/i.test(value)) return false;
    return value.split(/[\\\\/]+/).every(part => part && part !== "." && part !== ".." && !part.includes("\0"));
  });
}
function videoFiles(torrent) {
  return torrent.files.map((file, index) => ({
    index, name: safeName(file.name, "video-" + index),
    path: safeName(file.path, "video-" + index),
    length: Number(file.length) || 0
  })).filter(file => VIDEO.test(file.name));
}
function waitReady(torrent, timeout = 30_000) {
  return new Promise((resolve, reject) => {
    if (torrent.ready) return resolve(torrent);
    const timer = setTimeout(() => reject(new Error("Torrent metadata timed out.")), timeout);
    const cleanup = () => { clearTimeout(timer); torrent.removeListener("ready", ready); torrent.removeListener("error", error); };
    const ready = () => { cleanup(); resolve(torrent); };
    const error = err => { cleanup(); reject(err); };
    torrent.once("ready", ready);
    torrent.once("error", error);
  });
}
async function getTorrent(magnet) {
  const hash = infoHash(magnet);
  if (!hash) throw new Error("Invalid torrent identifier.");
  const existing = torrents.get(hash);
  if (existing) { existing.lastUsed = Date.now(); await existing.readyPromise; return existing; }
  if (torrents.size >= MAX_JOBS) {
    const evictable = [...torrents.entries()]
      .filter(([, item]) => !item.initializing && item.activeStreams === 0)
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
    if (!evictable) throw new Error("Download service is busy. Try again shortly.");
    const [oldHash, oldEntry] = evictable;
    torrents.delete(oldHash);
    try { await oldEntry.torrent.destroy({ destroyStore: true }); } catch {}
    await rm(oldEntry.directory, { recursive: true, force: true }).catch(() => {});
  }
  const directory = await mkdtemp(path.join(os.tmpdir(), "vivid-torrent-"));
  const torrent = client.add(sanitizeMagnet(magnet), { path: directory, deselect: true });
  const entry = { torrent, directory, lastUsed: Date.now(), activeStreams: 0, initializing: true, readyPromise: waitReady(torrent) };
  torrents.set(hash, entry);
  try {
    await entry.readyPromise;
    if (!hasSafeTorrentPaths(torrent)) throw new Error("Torrent contains an unsafe file path.");
    entry.initializing = false;
    return entry;
  } catch (error) {
    torrents.delete(hash);
    try { await torrent.destroy({ destroyStore: true }); } catch {}
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}
function streamOne(req, res, entry, file, name) {
  const filename = safeName(name || file.name, "Vivid-Cinema-download");
  res.writeHead(200, {
    "Content-Type": "application/octet-stream",
    "Content-Length": String(file.length),
    "Content-Disposition": 'attachment; filename="' + filename.replace(/["\\]/g, "_") + '"',
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  file.select();
  const stream = file.createReadStream();
  entry.activeStreams += 1;
  activeStreams += 1;
  let idleTimer = setTimeout(() => stream.destroy(new Error("Torrent source stopped delivering data.")), 45_000);
  stream.on("data", () => { entry.lastUsed = Date.now(); clearTimeout(idleTimer); idleTimer = setTimeout(() => stream.destroy(new Error("Torrent source stopped delivering data.")), 45_000); });
  let released = false;
  const release = () => { if (!released) { released = true; clearTimeout(idleTimer); entry.activeStreams = Math.max(0, entry.activeStreams - 1); activeStreams = Math.max(0, activeStreams - 1); entry.lastUsed = Date.now(); } };
  const stop = () => { if (!stream.destroyed) stream.destroy(); release(); };
  stream.once("end", release);
  stream.once("close", release);
  req.on("aborted", stop);
  res.on("close", stop);
  res.on("finish", release);
  stream.on("error", error => { if (!res.headersSent) send(res, 502, { error: error.message }); else res.destroy(error); });
  stream.pipe(res);
}
function streamZip(req, res, entry, files, title) {
  const filename = safeName(title, "Vivid-Cinema-season") + ".zip";
  res.writeHead(200, {
    "Content-Type": "application/zip",
    "Content-Disposition": 'attachment; filename="' + filename.replace(/["\\]/g, "_") + '"',
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  const zip = archiver("zip", { zlib: { level: 0 } });
  entry.activeStreams += 1;
  activeStreams += 1;
  let idleTimer = setTimeout(() => zip.destroy(new Error("Torrent source stopped delivering data.")), 45_000);
  let released = false;
  const release = () => { if (!released) { released = true; clearTimeout(idleTimer); entry.activeStreams = Math.max(0, entry.activeStreams - 1); activeStreams = Math.max(0, activeStreams - 1); entry.lastUsed = Date.now(); } };
  const stop = () => { if (!zip.destroyed) zip.destroy(); release(); };
  zip.once("end", release);
  zip.once("close", release);
  req.on("aborted", stop);
  res.on("close", stop);
  res.on("finish", release);
  zip.on("error", error => { release(); res.destroy(error); });
  zip.pipe(res);
  for (const file of files) {
    entry.torrent.files[file.index].select();
    const stream = entry.torrent.files[file.index].createReadStream();
    stream.on("data", () => {
      entry.lastUsed = Date.now();
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => zip.destroy(new Error("Torrent source stopped delivering data.")), 45_000);
    });
    zip.append(stream, { name: safeName(file.name, "episode-" + file.index) });
  }
  zip.finalize();
}
async function handle(req, res) {
  if (req.url === "/health" && req.method === "GET") {
    return send(res, 200, { ok: true, service: "vivid-download-bridge", capacity: Math.max(0, Math.min(MAX_JOBS - torrents.size, MAX_ACTIVE_STREAMS - activeStreams)) });
  }
  if (!authorized(req)) return send(res, 401, { error: "Unauthorized." });
  if (req.method !== "POST" || !["/v1/inspect", "/v1/download"].includes(req.url)) {
    return send(res, 404, { error: "Not found." });
  }
  const action = req.url === "/v1/download" ? "download" : "inspect";
  const clientIp = String(req.headers["x-vivid-client-ip"] || "unknown").slice(0, 64);
  if (!takeClientLimit(clientIp, action)) return send(res, 429, { error: "Too many requests." });
  let body;
  try { body = await readBody(req); } catch { return send(res, 400, { error: "Invalid request." }); }
  try {
    const entry = await getTorrent(body.magnet);
    entry.lastUsed = Date.now();
    const available = videoFiles(entry.torrent);
    if (req.url === "/v1/inspect") {
      return send(res, 200, { files: available, totalBytes: available.reduce((sum, file) => sum + file.length, 0) });
    }
    const indexes = Array.isArray(body.fileIndexes) ? [...new Set(body.fileIndexes.map(Number))] : [];
    const selected = indexes.map(index => available.find(file => file.index === index)).filter(Boolean);
    if (!selected.length || selected.length !== indexes.length || selected.length > 150) {
      return send(res, 400, { error: "The selected media files are invalid." });
    }
    const selectedBytes = selected.reduce((sum, file) => sum + file.length, 0);
    if (selectedBytes > MAX_SELECTED_BYTES) return send(res, 413, { error: "The selected download exceeds the bridge size limit." });
    if (activeStreams >= MAX_ACTIVE_STREAMS) return send(res, 429, { error: "Download service is busy. Try again shortly." });
    if (selected.length === 1) return streamOne(req, res, entry, entry.torrent.files[selected[0].index], body.filename || selected[0].name);
    return streamZip(req, res, entry, selected, body.filename || body.title || "Vivid-Cinema-season");
  } catch (error) {
    return send(res, 503, { error: safeName(error?.message, "Download source unavailable.") });
  }
}
const server = http.createServer((req, res) => {
  handle(req, res).catch(() => { if (!res.headersSent) send(res, 500, { error: "Download bridge error." }); else res.destroy(); });
});
server.listen(PORT, "0.0.0.0", () => {
  if (!TOKEN) process.stderr.write("VIVID_DOWNLOAD_BRIDGE_TOKEN is required; API requests will be rejected.\n");
  process.stdout.write("Vivid download bridge listening on " + PORT + "\n");
});
const cleanup = setInterval(async () => {
  const now = Date.now();
  for (const [hash, entry] of torrents) {
    if (entry.initializing || entry.activeStreams > 0 || now - entry.lastUsed < IDLE_TTL) continue;
    torrents.delete(hash);
    try { await entry.torrent.destroy({ destroyStore: true }); } catch {}
    await rm(entry.directory, { recursive: true, force: true }).catch(() => {});
  }
}, 60_000);
cleanup.unref();
process.on("SIGTERM", async () => {
  clearInterval(cleanup);
  server.close();
  try { await client.destroy(); } catch {}
  process.exit(0);
});
