const { app, BrowserWindow, Menu, dialog, shell, session, ipcMain, net, protocol } = require("electron");
// Enable Chromium's AudioVideoTracks API for embedded audio track selection in the Windows player.
app.commandLine.appendSwitch("enable-blink-features", "AudioVideoTracks");
const { performance } = require("node:perf_hooks");
const startupStartedAt = performance.now();
const startupDiagnosticsEnabled = process.env.VIVID_PERF_DIAGNOSTICS === "1" ||
  app.commandLine.hasSwitch("vivid-perf");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { createMediaResponse } = require("./media-protocol.cjs");
const { isPermissionAllowed } = require("./permission-policy.cjs");
const { createLocalMediaRegistry, isSupportedLocalVideoFile, LOCAL_VIDEO_EXTENSIONS } = require("./local-media.cjs");
const { createMpvPlayerPrototype } = require("./mpv-player-prototype.cjs");
const { normalizeNativePlayerBounds, resolveNativePlayerScreenBounds } = require("./native-player-bounds.cjs");
protocol.registerSchemesAsPrivileged([{ scheme: "vivid-media", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

const appRoot = app.getAppPath();
const windowsIcon = path.join(appRoot, "icons", "vivid-icon.ico");
const appIcon = fs.existsSync(windowsIcon)
  ? windowsIcon
  : path.join(appRoot, "icons", "vivid-icon-180.png");
const mimeTypes = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2",
  ".mp4": "video/mp4"
};

if (process.platform === "win32") {
  app.setAppUserModelId("com.axisvision.vividcinema");
}
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();
else app.on("second-instance", () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
});

const PROXIED_API_PATHS = new Set([
  "/api/anime-premium/playback",
  "/api/anime-premium/progress",
  "/api/anime-premium/profile",
  "/api/african-stories/submissions",
  "/api/ai"
]);

async function proxyCloudflareApiRequest(req, res, parsedUrl) {
  if (!PROXIED_API_PATHS.has(parsedUrl.pathname)) {
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" })
      .end(JSON.stringify({ ok: false, code: "api-route-not-found" }));
    return;
  }
  const method = req.method || "GET";
  if (!["GET", "POST", "OPTIONS"].includes(method)) {
    res.writeHead(405, { Allow: "GET, POST, OPTIONS" }).end();
    return;
  }
  try {
    const headers = new Headers({ Accept: req.headers.accept || "application/json", Origin: HOSTED_APP_ORIGIN });
    if (req.headers.authorization) headers.set("Authorization", req.headers.authorization);
    if (req.headers["content-type"]) headers.set("Content-Type", req.headers["content-type"]);
    if (req.headers["x-firebase-appcheck"]) headers.set("X-Firebase-AppCheck", req.headers["x-firebase-appcheck"]);
    if (req.headers["x-app-check-token"]) headers.set("X-App-Check-Token", req.headers["x-app-check-token"]);
    let body;
    if (method === "POST") {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 262144) {
          res.writeHead(413, { "Content-Type": "application/json; charset=utf-8" })
            .end(JSON.stringify({ ok: false, code: "request-too-large" }));
          return;
        }
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks);
    }
    const upstreamUrl = new URL(parsedUrl.pathname + parsedUrl.search, HOSTED_APP_ORIGIN);
    const timeoutMs = parsedUrl.pathname === "/api/ai" ? 60000 : 20000;
    const upstream = await fetch(upstreamUrl, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
    const responseHeaders = {
      "Content-Type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
      "Cache-Control": upstream.headers.get("cache-control") || "no-store"
    };
    for (const name of ["retry-after", "etag", "last-modified", "content-disposition"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders[name] = value;
    }
    const payload = method === "OPTIONS" ? Buffer.alloc(0) : Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, responseHeaders).end(payload);
  } catch (error) {
    console.warn("Vivid Cloudflare API proxy failed:", error?.message || error);
    res.writeHead(502, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" })
      .end(JSON.stringify({ ok: false, code: "cloudflare-api-unreachable", message: "Vivid services are unreachable. Reconnect to the internet and retry." }));
  }
}

function createLocalServer(root) {
  const absoluteRoot = path.resolve(root);
  // Keep the localhost desktop shell under the exact CSP used by Vivid Hosting.
  // Reading the canonical _headers file avoids a weaker, duplicated desktop policy.
  const hostingHeaders = fs.readFileSync(path.join(absoluteRoot, "_headers"), "utf8");
  const contentSecurityPolicy = hostingHeaders.match(/^\s*Content-Security-Policy:\s*(.+)$/m)?.[1]?.trim();
  const permissionsPolicy = hostingHeaders.match(/^\s*Permissions-Policy:\s*(.+)$/m)?.[1]?.trim();
  if (!contentSecurityPolicy) throw new Error("Vivid Hosting Content-Security-Policy is missing from _headers.");
  return http.createServer((req, res) => {
    let parsedUrl;
    let pathname;
    try {
      parsedUrl = new URL(req.url || "/", "http://localhost");
      pathname = decodeURIComponent(parsedUrl.pathname);
    } catch {
      res.writeHead(400).end("Bad request");
      return;
    }
    if (PROXIED_API_PATHS.has(pathname)) {
      void proxyCloudflareApiRequest(req, res, parsedUrl);
      return;
    }
    if (!["GET", "HEAD"].includes(req.method || "GET")) {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    if (pathname === "/") pathname = "/home.html";
    const target = path.resolve(absoluteRoot, "." + pathname);
    if (target !== absoluteRoot && !target.startsWith(absoluteRoot + path.sep)) {
      res.writeHead(403).end("Forbidden");
      return;
    }
    fs.stat(target, (statError, stat) => {
      if (statError || !stat.isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
        return;
      }
      const etag = 'W/"' + stat.size.toString(16) + "-" + Math.trunc(stat.mtimeMs).toString(16) + '"';
      const lastModified = stat.mtime.toUTCString();
      const ifNoneMatch = req.headers["if-none-match"];
      const ifModifiedSince = req.headers["if-modified-since"];
      const notModified = (ifNoneMatch && ifNoneMatch.split(",").map(value => value.trim()).includes(etag)) ||
        (!ifNoneMatch && ifModifiedSince && Number.isFinite(Date.parse(ifModifiedSince)) &&
          Date.parse(ifModifiedSince) >= Math.floor(stat.mtimeMs / 1000) * 1000);
      const isHtml = path.extname(target).toLowerCase() === ".html";
      const cacheHeaders = {
        "ETag": etag,
        "Last-Modified": lastModified,
        // HTML always revalidates. Versioned desktop launches clear the asset
        // cache once, so bundled JS/CSS/images can then be reused across routes.
        "Cache-Control": isHtml ? "no-cache" : "private, max-age=2592000, immutable",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Content-Security-Policy": contentSecurityPolicy,
        "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
        "Cross-Origin-Resource-Policy": "same-site",
        "X-Permitted-Cross-Domain-Policies": "none",
        "X-DNS-Prefetch-Control": "off"
      };
      if (path.extname(target).toLowerCase() === ".html") {
        cacheHeaders["X-Frame-Options"] = "SAMEORIGIN";
        if (permissionsPolicy) cacheHeaders["Permissions-Policy"] = permissionsPolicy;
      }
      if (notModified) {
        res.writeHead(304, cacheHeaders).end();
        return;
      }
      res.writeHead(200, {
        ...cacheHeaders,
        "Content-Type": mimeTypes[path.extname(target).toLowerCase()] || "application/octet-stream"
      });
      if (req.method === "HEAD") return res.end();
      const stream = fs.createReadStream(target);
      stream.on("error", () => { if (!res.headersSent) res.writeHead(500); res.end(); });
      stream.pipe(res);
    });
  });
}

let localServer;
let localOrigin;
let desktopServicesReady = false;
let downloadEngine;
let downloadEngineOwner = null;
let activeDownloadOwner = "guest";
let downloadOwnerSwitchQueue = Promise.resolve();
let nativePlayer = null;
let nativePlayerHostWindow = null;
let nativePlayerOwner = null;
let nativePlayerSenderId = null;
let nativePlayerPosition = null;
let nativePlayerParentWindow = null;
let nativePlayerRelativeBounds = null;
let nativePlayerParentMoveHandler = null;
let nativePlayerParentClosedHandler = null;
let nativePlayerLastSavedAt = 0;
let autoUpdater = null;
let autoUpdaterListenersInstalled = false;
function markStartup(stage) {
  if (!startupDiagnosticsEnabled) return;
  const elapsedMs = Math.round(performance.now() - startupStartedAt);
  console.info("[Vivid startup] " + stage + ": " + elapsedMs + "ms");
  try {
    // Electron reports the main, renderer, GPU and utility processes here.
    // Keep this opt-in and local: normal launches do not collect or log metrics.
    const processes = app.getAppMetrics().map(metric => ({
      pid: metric.pid,
      type: metric.type,
      cpuPercent: Math.round((Number(metric.cpu?.percentCPUUsage) || 0) * 10) / 10,
      workingSetMiB: Math.round((Number(metric.memory?.workingSetSize) || 0) / 102.4) / 10,
      privateMiB: Math.round((Number(metric.memory?.privateBytes) || 0) / 104857.6) / 10
    }));
    console.info("[Vivid startup metrics] " + JSON.stringify({
      stage,
      elapsedMs,
      processes
    }));
  } catch (error) {
    console.warn("[Vivid startup metrics] unavailable:", error?.message || error);
  }
}

function normalizeDownloadOwner(value) {
  const owner = String(value || "").trim();
  if (!owner || owner.length > 256 || owner.includes("/") || owner.includes(String.fromCharCode(92)) || Array.from(owner).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
    throw new TypeError("A valid Vivid account/profile download owner is required.");
  }
  return owner;
}

function resolveLegacyDownloadStorage(ownerId) {
  const markerPath = path.join(app.getPath("userData"), "vivid-downloads-profile-owner.json");
  let marker = null;
  try { marker = JSON.parse(fs.readFileSync(markerPath, "utf8")); } catch {}
  if (!marker?.ownerId && ownerId !== "guest" && ownerId.endsWith("::owner")) {
    fs.mkdirSync(path.dirname(markerPath), { recursive: true });
    const temporary = markerPath + ".tmp";
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, ownerId }), "utf8");
    fs.renameSync(temporary, markerPath);
    marker = { ownerId };
  }
  // The first signed-in profile claims the existing global offline library.
  // After that, every other profile (including guest) gets a separate folder.
  return !marker?.ownerId ? ownerId === "guest" : String(marker.ownerId) === ownerId;
}

function ensureDownloadEngine() {
  if (!downloadEngine) {
    const { DesktopDownloadEngine } = require("./download-engine.cjs");
    downloadEngine = new DesktopDownloadEngine({
      app, BrowserWindow, dialog, shell, deferTorrentClient: true,
      ownerId: activeDownloadOwner,
      legacyStorage: resolveLegacyDownloadStorage(activeDownloadOwner)
    });
    downloadEngineOwner = activeDownloadOwner;
  }
  if (downloadEngineOwner !== activeDownloadOwner) {
    throw new Error("The active Vivid profile changed. Reopen the offline library and retry.");
  }
  return downloadEngine;
}

function setDownloadOwner(value) {
  const nextOwner = normalizeDownloadOwner(value);
  const task = downloadOwnerSwitchQueue.catch(() => {}).then(async () => {
    if (nextOwner === activeDownloadOwner && downloadEngineOwner === nextOwner && downloadEngine) {
      await downloadEngine.ready;
      return { ownerId: nextOwner };
    }
    const previousOwner = activeDownloadOwner;
    const previousEngine = downloadEngine;
    if (nativePlayerOwner === previousOwner) await stopNativePlayer();
    // Change the active key before awaiting shutdown so concurrent IPC calls
    // cannot keep using the outgoing profile's engine.
    activeDownloadOwner = nextOwner;
    try {
      if (previousEngine) await previousEngine.shutdown();
    } catch (error) {
      activeDownloadOwner = previousOwner;
      throw error;
    }
    downloadEngine = null;
    downloadEngineOwner = null;
    const engine = ensureDownloadEngine();
    await engine.ready;
    return { ownerId: nextOwner };
  });
  downloadOwnerSwitchQueue = task.catch(() => {});
  return task;
}

function nativePlayerExecutablePath() {
  const root = app.isPackaged
    ? process.resourcesPath
    : path.join(app.getAppPath(), "resources");
  return path.join(root, "native-player", "mpv.exe");
}

function nativePlayerRuntimeAvailable() {
  const executablePath = nativePlayerExecutablePath();
  return process.platform === "win32" &&
    fs.existsSync(executablePath) &&
    fs.existsSync(path.join(path.dirname(executablePath), "vulkan-1.dll")) &&
    fs.existsSync(path.join(path.dirname(executablePath), "scripts", "osc.lua"));
}

function sendNativePlayerState(payload) {
  const sender = nativePlayerSenderId
    ? BrowserWindow.getAllWindows().find(win => !win.isDestroyed() && win.webContents.id === nativePlayerSenderId)?.webContents
    : null;
  if (sender && !sender.isDestroyed()) sender.send("vivid-native-player-state", payload);
}

function clearNativePlayerParentTracking() {
  if (nativePlayerParentWindow && nativePlayerParentMoveHandler) {
    for (const eventName of ["move", "resize", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen"]) {
      nativePlayerParentWindow.removeListener(eventName, nativePlayerParentMoveHandler);
    }
    if (nativePlayerParentClosedHandler) nativePlayerParentWindow.removeListener("closed", nativePlayerParentClosedHandler);
  }
  nativePlayerParentWindow = null;
  nativePlayerRelativeBounds = null;
  nativePlayerParentMoveHandler = null;
  nativePlayerParentClosedHandler = null;
}

async function stopNativePlayer() {
  const current = nativePlayer;
  const hostWindow = nativePlayerHostWindow;
  const position = nativePlayerPosition;
  clearNativePlayerParentTracking();
  nativePlayer = null;
  nativePlayerHostWindow = null;
  nativePlayerOwner = null;
  nativePlayerSenderId = null;
  nativePlayerPosition = null;
  if (position?.jobId && downloadEngine && downloadEngineOwner === position.ownerId && Number.isFinite(position.seconds)) {
    try { await downloadEngine.setPlaybackPosition(position.jobId, position.fileIndex, position.seconds); } catch {}
  }
  // Hide the native host immediately so a stopped MPV surface can never
  // remain as a black rectangle over the library while shutdown completes.
  if (hostWindow && !hostWindow.isDestroyed()) {
    try { hostWindow.hide(); } catch {}
  }
  if (current) {
    try { await current.stop(); } catch (error) { console.warn("Vivid native player shutdown failed:", error?.message || error); }
  }
  // This host exists only to embed MPV. Destroy it rather than relying on a
  // normal close event (the window is deliberately marked non-closable).
  if (hostWindow && !hostWindow.isDestroyed()) {
    try { hostWindow.destroy(); } catch {}
  }
  return Boolean(current);
}

function resolveNativePlayerScreenBoundsForWindow(parentWindow, relativeBounds) {
  if (!parentWindow || parentWindow.isDestroyed()) throw new Error("The Vivid app window is unavailable.");
  return resolveNativePlayerScreenBounds(parentWindow.getContentBounds(), relativeBounds, parentWindow.webContents.getZoomFactor());
}

function applyNativePlayerBounds() {
  if (!nativePlayerHostWindow || nativePlayerHostWindow.isDestroyed() ||
      !nativePlayerParentWindow || nativePlayerParentWindow.isDestroyed() ||
      !nativePlayerRelativeBounds) return false;
  nativePlayerHostWindow.setBounds(resolveNativePlayerScreenBoundsForWindow(nativePlayerParentWindow, nativePlayerRelativeBounds));
  return true;
}

async function createNativePlayerHost(parentWindow, bounds) {
  if (!parentWindow || parentWindow.isDestroyed()) throw new Error("The Vivid app window is unavailable.");
  const host = new BrowserWindow({
    parent: parentWindow,
    x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
    show: false, frame: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, closable: false,
    skipTaskbar: true, backgroundColor: "#000000",
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true }
  });
  try {
    // Match the tested integration path: initialise the host WebContents before
    // attaching MPV, otherwise the native child surface can be created too early.
    await host.loadURL("about:blank");
    const handle = host.getNativeWindowHandle();
    if (!Buffer.isBuffer(handle) || handle.length < 4) throw new Error("Could not obtain the embedded MPV host window handle.");
    // mpv's Win32 --wid contract is a uint32_t HWND, even in a 64-bit process.
    const hwnd = handle.readUInt32LE(0);
    if (!hwnd) throw new Error("The embedded MPV host returned a null HWND.");
    const windowId = String(hwnd);
    host.show();
    return { host, windowId };
  } catch (error) {
    if (!host.isDestroyed()) host.destroy();
    throw error;
  }
}

function updateNativePlayerBounds(bounds) {
  if (!nativePlayerHostWindow || nativePlayerHostWindow.isDestroyed()) return false;
  nativePlayerRelativeBounds = normalizeNativePlayerBounds(bounds, false);
  return applyNativePlayerBounds();
}

async function startNativePlayer(mediaPath, senderId, { jobId = null, fileIndex = 0, bounds } = {}) {
  if (process.platform !== "win32") throw new Error("The native Vivid player is available in the Windows app.");
  const executablePath = nativePlayerExecutablePath();
  if (!nativePlayerRuntimeAvailable()) return { available: false, reason: "The MPV runtime, Vulkan loader, or on-screen controller is missing from this build." };
  if (nativePlayer || nativePlayerHostWindow) await stopNativePlayer();
  const parentWindow = BrowserWindow.getAllWindows().find(win => !win.isDestroyed() && win.webContents.id === senderId);
  if (!parentWindow) throw new Error("The Vivid app window is unavailable.");
  const relativeBounds = normalizeNativePlayerBounds(bounds);
  const screenBounds = resolveNativePlayerScreenBoundsForWindow(parentWindow, relativeBounds);
  const { host, windowId } = await createNativePlayerHost(parentWindow, screenBounds);
  nativePlayerHostWindow = host;
  nativePlayerParentWindow = parentWindow;
  nativePlayerRelativeBounds = relativeBounds;
  nativePlayerParentMoveHandler = () => { applyNativePlayerBounds(); };
  for (const eventName of ["move", "resize", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen"]) {
    parentWindow.on(eventName, nativePlayerParentMoveHandler);
  }
  nativePlayerParentClosedHandler = () => { void stopNativePlayer(); };
  parentWindow.once("closed", nativePlayerParentClosedHandler);
  host.once("closed", () => {
    if (nativePlayerHostWindow !== host) return;
    nativePlayerHostWindow = null;
    void stopNativePlayer();
  });
  const player = createMpvPlayerPrototype();
  const savedPosition = jobId ? ensureDownloadEngine().getPlaybackPosition(jobId, fileIndex) : 0;
  let result;
  try {
    result = await player.start(mediaPath, { executablePath, hardwareDecode: "auto-safe", startAt: savedPosition, headless: false, windowId, oscScriptPath: path.join(path.dirname(executablePath), "scripts", "osc.lua") });
  } catch (error) {
    nativePlayerHostWindow = null;
    clearNativePlayerParentTracking();
    if (!host.isDestroyed()) host.destroy();
    throw error;
  }
  nativePlayer = player;
  nativePlayerOwner = jobId ? activeDownloadOwner : null;
  nativePlayerSenderId = senderId;
  nativePlayerPosition = jobId ? { jobId: String(jobId), fileIndex: Math.max(0, Number(fileIndex) || 0), ownerId: activeDownloadOwner, seconds: savedPosition, duration: 0 } : null;
  nativePlayerLastSavedAt = 0;
  player.on("event", message => {
    if (message.event !== "property-change") return;
    const name = message.name;
    const value = message.data;
    if (name === "time-pos" && nativePlayerPosition && Number.isFinite(Number(value))) {
      nativePlayerPosition.seconds = Math.max(0, Number(value));
      const now = Date.now();
      if (now - nativePlayerLastSavedAt >= 10000) {
        nativePlayerLastSavedAt = now;
        const current = nativePlayerPosition;
        if (downloadEngine && downloadEngineOwner === current.ownerId) {
          void downloadEngine.setPlaybackPosition(current.jobId, current.fileIndex, current.seconds).catch(() => {});
        }
      }
    } else if (name === "duration" && nativePlayerPosition && Number.isFinite(Number(value))) {
      nativePlayerPosition.duration = Math.max(0, Number(value));
    }
    sendNativePlayerState({ type: "property", name, value });
  });
  player.on("exit", detail => {
    if (nativePlayer !== player) return;
    const current = nativePlayerPosition;
    if (current?.jobId && downloadEngine && downloadEngineOwner === current.ownerId && Number.isFinite(current.seconds)) {
      void downloadEngine.setPlaybackPosition(current.jobId, current.fileIndex, current.seconds).catch(() => {});
    }
    nativePlayer = null;
    nativePlayerOwner = null;
    nativePlayerSenderId = null;
    nativePlayerPosition = null;
    const hostWindow = nativePlayerHostWindow;
    nativePlayerHostWindow = null;
    clearNativePlayerParentTracking();
    if (hostWindow && !hostWindow.isDestroyed()) {
      try { hostWindow.close(); } catch {}
    }
    sendNativePlayerState({ type: "exit", detail });
  });
  // mpv may load the media and emit its initial observed-property messages
  // before the IPC client connects and before the renderer listeners exist.
  // Reconcile the current state after subscribing so duration, tracks and
  // resume position are not lost during process startup.
  // Return as soon as MPV has accepted the file. Initial UI state is
  // reconciled asynchronously so property reads do not delay first video paint.
  void Promise.allSettled([
    "time-pos", "duration", "pause", "track-list"
  ].map(async name => {
    const response = await player.getProperty(name);
    const value = response?.data;
    if (name === "time-pos" && nativePlayerPosition && Number.isFinite(Number(value))) {
      nativePlayerPosition.seconds = Math.max(0, Number(value));
    } else if (name === "duration" && nativePlayerPosition && Number.isFinite(Number(value))) {
      nativePlayerPosition.duration = Math.max(0, Number(value));
    }
    sendNativePlayerState({ type: "property", name, value });
  })).then(entries => {
    for (const entry of entries) {
      if (entry.status === "rejected") console.warn("Could not read initial native-player property:", entry.reason?.message || entry.reason);
    }
  });
  sendNativePlayerState({ type: "started", backend: result.backend, hardwareDecode: result.hardwareDecode });
  return { available: true, backend: result.backend, hardwareDecode: result.hardwareDecode };
}

function ensureAutoUpdater() {
  if (!autoUpdater) {
    const { autoUpdater: updater } = require("electron-updater");
    autoUpdater = updater;
  }
  if (!autoUpdaterListenersInstalled) {
    autoUpdaterListenersInstalled = true;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowDowngrade = false;
    autoUpdater.on("update-available", info => sendUpdateStatus({ state: "available", version: info.version }));
    autoUpdater.on("download-progress", progress => {
      sendUpdateStatus({ state: "downloading", percent: Math.max(0, Math.min(100, Math.round(progress.percent || 0))) });
    });
    autoUpdater.on("update-downloaded", info => sendUpdateStatus({ state: "downloaded", version: info.version }));
    autoUpdater.on("error", error => {
      console.warn("Vivid Cinema update check/install issue:", error?.message || error);
      sendUpdateStatus({ state: "error" });
    });
  }
  return autoUpdater;
}
const mediaToken = crypto.randomBytes(32).toString("hex");
const localMediaRegistry = createLocalMediaRegistry({ maxEntries: 8 });
const HOSTED_APP_URL = "https://vivid-cinema.pages.dev/home.html";
const HOSTED_APP_ORIGIN = new URL(HOSTED_APP_URL).origin;
// Keep the offline fallback on one origin so Firebase Auth and onboarding storage survive relaunches.
const LOCAL_SERVER_PORT = 43821;
const supportsOneClickUpdates = app.isPackaged && process.platform === "win32" &&
  !process.env.PORTABLE_EXECUTABLE_FILE && !process.env.PORTABLE_EXECUTABLE_DIR;
const LOADING_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Vivid Cinema</title><style>
*{box-sizing:border-box}html,body{margin:0;min-height:100%;background:#050608;color:#f7f8fc;font-family:Segoe UI,system-ui,sans-serif}
body{min-height:100vh;display:grid;place-items:center;background:radial-gradient(ellipse at 50% 42%,#12172b 0%,#080a12 43%,#050608 78%)}
main{text-align:center;padding:28px}.brand{font-size:clamp(28px,4vw,42px);font-weight:750;letter-spacing:-1.6px}.brand span{font-weight:400;color:#a8b2c7}
p{margin:18px 0 22px;color:#9ca6bb;font-size:14px;letter-spacing:.02em}
.track{width:118px;height:3px;margin:auto;overflow:hidden;border-radius:8px;background:#ffffff20}.track span{display:block;width:42%;height:100%;border-radius:inherit;background:linear-gradient(90deg,#16c8ff,#6a5cff,#ff8a26);animation:move 1.25s ease-in-out infinite alternate}
@keyframes move{from{transform:translateX(-5%)}to{transform:translateX(145%)}}
@media(prefers-reduced-motion:reduce){.track span{animation:none}}
</style></head><body><main role="status" aria-live="polite"><div class="brand">Vivid<span>Cinema</span></div><p>Preparing your cinema experience…</p><div class="track" aria-hidden="true"><span></span></div></main></body></html>`;
const LOADING_URL = "data:text/html;charset=utf-8," + encodeURIComponent(LOADING_HTML);
const RECOVERY_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vivid Cinema recovery</title>
<style>*{box-sizing:border-box}html,body{margin:0;min-height:100%;background:#050608;color:#f7f8fc;font-family:Segoe UI,system-ui,sans-serif}body{min-height:100vh;display:grid;place-items:center;text-align:center}main{max-width:520px;padding:32px}.brand{font-size:34px;font-weight:750;letter-spacing:-1px}.brand span{font-weight:400;color:#a8b2c7}p{color:#aab3c5;line-height:1.6}a{display:inline-block;margin:14px 6px 0;padding:12px 20px;border-radius:12px;background:#7565ff;color:white;text-decoration:none;font-weight:650}a.secondary{background:#252a3b}</style></head>
<body><main role="status"><div class="brand">Vivid<span>Cinema</span></div><h1>We couldn’t open the bundled app</h1><p>Your account and downloads have not been cleared. Restart Vivid Cinema. If the problem continues, reinstall the latest Windows version.</p><a href="https://vivid-cinema.pages.dev/home.html" target="_blank" rel="noopener noreferrer">Open Vivid website in browser</a><!--LOCAL_RETRY_LINK--></main></body></html>`;
const RECOVERY_URL = "data:text/html;charset=utf-8," + encodeURIComponent(RECOVERY_HTML);

async function refreshDesktopAssetCacheForVersion() {
  const markerPath = path.join(app.getPath("userData"), "desktop-asset-cache-version.json");
  let cachedVersion = null;
  try { cachedVersion = JSON.parse(await fs.promises.readFile(markerPath, "utf8")).version || null; } catch {}
  const currentVersion = app.getVersion();
  if (cachedVersion === currentVersion) return false;
  try {
    await session.defaultSession.clearCache();
    await fs.promises.mkdir(path.dirname(markerPath), { recursive: true });
    const temporaryPath = markerPath + ".tmp";
    await fs.promises.writeFile(temporaryPath, JSON.stringify({ version: currentVersion }), "utf8");
    await fs.promises.rename(temporaryPath, markerPath);
    return true;
  } catch (error) {
    console.warn("Vivid could not refresh its versioned asset cache; continuing without the cache optimization:", error?.message || error);
    return false;
  }
}

async function startLocalServer() {
  // Prefer the same origin every launch. Try a small stable range only if another
  // local process already owns the preferred port; never choose a random port.
  let lastError = null;
  for (let offset = 0; offset < 5; offset += 1) {
    const port = LOCAL_SERVER_PORT + offset;
    const candidate = createLocalServer(appRoot);
    try {
      await new Promise((resolve, reject) => {
        candidate.once("error", reject);
        candidate.listen(port, "localhost", resolve);
      });
      localServer = candidate;
      localOrigin = "http://localhost:" + port;
      return;
    } catch (error) {
      candidate.removeAllListeners();
      if (error?.code !== "EADDRINUSE") throw error;
      lastError = error;
    }
  }
  throw lastError || new Error("Unable to start local app server on a stable port");
}

function installApplicationMenu() { Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: "Vivid Cinema", submenu: [{ label: "About Vivid Cinema", click: async () => dialog.showMessageBox({ title: "About Vivid Cinema", message: "Vivid Cinema", detail: "Version " + app.getVersion() + "\\nA cinematic discovery experience by Axis Vision.", buttons: ["OK"] }) }, { type: "separator" }, { role: "quit", label: "Exit Vivid Cinema" }] }, { label: "View", submenu: [{ role: "reload", label: "Reload", accelerator: "CmdOrCtrl+R" }, { role: "forceReload", label: "Force Reload", accelerator: "CmdOrCtrl+Shift+R" }, { type: "separator" }, { label: "Toggle Full Screen", accelerator: "F11", click: () => { const win = BrowserWindow.getFocusedWindow(); if (win) win.setFullScreen(!win.isFullScreen()); } }, { type: "separator" }, { label: "Zoom In", accelerator: "CmdOrCtrl+Plus", click: () => { const win = BrowserWindow.getFocusedWindow(); if (win) win.webContents.setZoomLevel(win.webContents.getZoomLevel() + 0.5); } }, { label: "Zoom Out", accelerator: "CmdOrCtrl+-", click: () => { const win = BrowserWindow.getFocusedWindow(); if (win) win.webContents.setZoomLevel(win.webContents.getZoomLevel() - 0.5); } }, { label: "Reset Zoom", accelerator: "CmdOrCtrl+0", click: () => { const win = BrowserWindow.getFocusedWindow(); if (win) win.webContents.setZoomLevel(0); } }] }, { label: "Help", submenu: [{ label: "Vivid Cinema Website", click: () => { void shell.openExternal(HOSTED_APP_URL); } }, { label: "Report an Issue", click: () => { void shell.openExternal("https://github.com/sensorylog/vivid-cinema/issues"); } }] }])); }


function isTrustedUpdateSender(event) {
  try {
    if (event.senderFrame !== event.sender.mainFrame) return false;
    const target = new URL(event.senderFrame.url);
    return Boolean(localOrigin && target.origin === new URL(localOrigin).origin);
  } catch { return false; }
}

function sendUpdateStatus(status) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("vivid-update-status", status);
  }
}


function isTrustedDownloadSender(event) {
  try {
    if (event.senderFrame !== event.sender.mainFrame) return false;
    const origin = new URL(event.senderFrame.url).origin;
    return Boolean(localOrigin && origin === new URL(localOrigin).origin);
  } catch { return false; }
}

function configureOfflineMediaProtocol() {
  protocol.handle("vivid-media", async request => {
    const url = new URL(request.url);
    if (url.searchParams.get("token") !== mediaToken) {
      return new Response("Forbidden", { status: 403 });
    }

    let filePath = null;
    if (url.hostname === "download") {
      let id;
      try { id = decodeURIComponent(url.pathname.slice(1)); }
      catch { return new Response("Invalid media id", { status: 400 }); }
      const fileIndex = Number(url.searchParams.get("file") || 0);
      filePath = downloadEngine && downloadEngine.mediaFile(id, fileIndex);
    } else if (url.hostname === "local") {
      let grantToken;
      try { grantToken = decodeURIComponent(url.pathname.slice(1)); }
      catch { return new Response("Invalid local media token", { status: 400 }); }
      const grant = localMediaRegistry.get(grantToken);
      filePath = grant?.filePath || null;
      if (!filePath || !isSupportedLocalVideoFile(filePath)) return new Response("Media not found", { status: 404 });
    } else {
      return new Response("Not found", { status: 404 });
    }

    if (!filePath) return new Response("Media not found", { status: 404 });
    let stat;
    try { stat = await fs.promises.stat(filePath); }
    catch { return new Response("Media not found", { status: 404 }); }
    if (!stat.isFile()) return new Response("Media not found", { status: 404 });
    return createMediaResponse(request, filePath, stat);
  });
}
function configureDownloadEngine() {
  // Register IPC endpoints at startup; construct the download runtime on first use.
  ipcMain.handle("vivid-download-set-owner", async (event, ownerId) => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted download owner request");
    return setDownloadOwner(ownerId);
  });
  ipcMain.handle("vivid-download-search", (event, query, media) => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted download request");
    return ensureDownloadEngine().search(query, media);
  });
  ipcMain.handle("vivid-download-start", (event, result, media) => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted download request");
    return ensureDownloadEngine().start(result, media);
  });
  ipcMain.handle("vivid-download-list", event => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted download request");
    return ensureDownloadEngine().list();
  });
  ipcMain.handle("vivid-playback-position-get", (event, id, fileIndex = 0) => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted playback request");
    return ensureDownloadEngine().getPlaybackPosition(id, fileIndex);
  });
  ipcMain.handle("vivid-playback-position-set", (event, id, fileIndex = 0, seconds = 0) => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted playback request");
    return ensureDownloadEngine().setPlaybackPosition(id, fileIndex, seconds);
  });
  ipcMain.handle("vivid-playback-position-clear", (event, id, fileIndex = 0) => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted playback request");
    return ensureDownloadEngine().clearPlaybackPosition(id, fileIndex);
  });
  ipcMain.handle("vivid-download-media-url", (event, id, fileIndex = 0) => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted download request");
    if (!ensureDownloadEngine().mediaFile(id, fileIndex)) throw new Error("This download is not ready to play.");
    return "vivid-media://download/" + encodeURIComponent(String(id)) + "?file=" + encodeURIComponent(String(fileIndex)) + "&token=" + mediaToken;
  });
  ipcMain.handle("vivid-local-media-open", async event => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted local media request");
    const parent = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(parent, {
      title: "Open a video in Vivid Cinema",
      properties: ["openFile"],
      filters: [{ name: "Video files", extensions: [...LOCAL_VIDEO_EXTENSIONS] }]
    });
    if (result.canceled || !result.filePaths?.length) return null;

    const selectedPath = await fs.promises.realpath(result.filePaths[0]);
    if (!isSupportedLocalVideoFile(selectedPath)) throw new Error("Choose a supported video file.");
    const stat = await fs.promises.stat(selectedPath);
    if (!stat.isFile()) throw new Error("The selected item is not a video file.");

    const token = localMediaRegistry.register(selectedPath, event.sender.id);
    return {
      token,
      url: "vivid-media://local/" + encodeURIComponent(token) + "?token=" + mediaToken,
      name: path.basename(selectedPath),
      size: stat.size
    };
  });
  ipcMain.handle("vivid-local-media-release", (event, token) => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted local media release");
    return localMediaRegistry.release(token, event.sender.id);
  });
  ipcMain.handle("vivid-native-player-available", event => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted native player request");
    return nativePlayerRuntimeAvailable();
  });
  ipcMain.handle("vivid-native-player-open-download", async (event, id, fileIndex = 0, bounds) => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted native player request");
    const index = Math.max(0, Math.floor(Number(fileIndex) || 0));
    const mediaPath = ensureDownloadEngine().mediaFile(id, index);
    if (!mediaPath) throw new Error("This downloaded video is not ready to play.");
    return startNativePlayer(mediaPath, event.sender.id, { jobId: id, fileIndex: index, bounds });
  });
  ipcMain.handle("vivid-native-player-open-local", async (event, bounds) => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted native player request");
    const parent = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(parent, {
      title: "Open a video in Vivid Cinema MPV Player",
      properties: ["openFile"],
      filters: [{ name: "Video files", extensions: [...LOCAL_VIDEO_EXTENSIONS] }]
    });
    if (result.canceled || !result.filePaths?.length) return null;
    const selectedPath = await fs.promises.realpath(result.filePaths[0]);
    if (!isSupportedLocalVideoFile(selectedPath)) throw new Error("Choose a supported video file.");
    const stat = await fs.promises.stat(selectedPath);
    if (!stat.isFile() || stat.size <= 0) throw new Error("The selected video file is empty or unavailable.");
    return startNativePlayer(selectedPath, event.sender.id, { bounds });
  });
  ipcMain.handle("vivid-native-player-bounds", (event, bounds) => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted native player layout request");
    return updateNativePlayerBounds(bounds);
  });
  ipcMain.handle("vivid-native-player-command", async (event, action, value) => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted native player control request");
    if (!nativePlayer?.connected) throw new Error("The native player is not running.");
    switch (action) {
      case "play": return nativePlayer.play();
      case "pause": return nativePlayer.pause();
      case "frame-step": return nativePlayer.frameStep();
      case "frame-back-step": return nativePlayer.frameBackStep();
      case "seek": return nativePlayer.seek(value);
      case "volume": return nativePlayer.setVolume(value);
      case "speed": return nativePlayer.setSpeed(value);
      case "audio-track": return nativePlayer.selectAudioTrack(value);
      case "subtitle-track": return nativePlayer.selectSubtitleTrack(value);
      case "tracks": return nativePlayer.getTracks();
      case "stop": return stopNativePlayer();
      default: throw new Error("Unsupported native player command.");
    }
  });
  ipcMain.handle("vivid-offline-url", event => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted offline navigation request");
    return localOrigin + "/my-downloads.html";
  });
  ipcMain.handle("vivid-download-folder", async event => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted download request");
    return ensureDownloadEngine().chooseFolder();
  });
  ipcMain.handle("vivid-download-control", (event, id, action) => {
    if (!isTrustedDownloadSender(event)) throw new Error("Untrusted download request");
    return ensureDownloadEngine().control(id, action);
  });
}

function configureAutoUpdates() {
  if (!supportsOneClickUpdates) return;
  ipcMain.handle("vivid-update-download", async event => {
    if (!isTrustedUpdateSender(event)) throw new Error("Untrusted update request");
    await ensureAutoUpdater().downloadUpdate();
    return true;
  });
  ipcMain.handle("vivid-update-install", event => {
    if (!isTrustedUpdateSender(event)) throw new Error("Untrusted update request");
    ensureAutoUpdater().quitAndInstall();
    return true;
  });
}

function scheduleUpdateChecks() {
  if (!supportsOneClickUpdates) return;
  const check = () => ensureAutoUpdater().checkForUpdates().catch(error => {
    console.warn("Vivid Cinema update check failed:", error?.message || error);
  });
  setTimeout(check, 15000);
  setInterval(check, 6 * 60 * 60 * 1000);
}

function isTrustedAppReferrer(referrerUrl) {
  try {
    const source = new URL(referrerUrl);
    const localAppOrigin = localOrigin ? new URL(localOrigin).origin : null;
    return source.origin === HOSTED_APP_ORIGIN || Boolean(localAppOrigin && source.origin === localAppOrigin);
  } catch { return false; }
}

function safeExternalTarget(rawUrl) {
  try {
    const target = new URL(rawUrl);
    if (target.protocol !== "https:" || target.username || target.password) return null;
    const hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (hostname === "localhost" || hostname.endsWith(".localhost") ||
        hostname.endsWith(".local") || hostname.endsWith(".internal") ||
        /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":")) return null;
    if (target.port && target.port !== "443") return null;
    return target.href;
  } catch { return null; }
}

function openExternalUrl(rawUrl) {
  const safeUrl = safeExternalTarget(rawUrl);
  if (!safeUrl) return false;
  void shell.openExternal(safeUrl).catch(error => console.warn("Vivid could not open the external link:", error));
  return true;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 960, minHeight: 640,
    show: false, fullscreen: true, backgroundColor: "#050608", autoHideMenuBar: true, title: "Vivid Cinema",
    icon: appIcon,
    webPreferences: { session: session.defaultSession, preload: path.join(__dirname, "preload.cjs"), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true }
  });

  markStartup("window-created");
  win.webContents.once("destroyed", () => { if (nativePlayerSenderId === win.webContents.id) void stopNativePlayer(); });
  win.webContents.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace && nativePlayerSenderId === win.webContents.id) void stopNativePlayer();
  });

  // Show a tiny local splash immediately; the bundled Windows interface loads from localhost.
  // Cloudflare remains the API origin, not the page UI. F11 or Escape exits full screen.
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F11") {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    } else if (input.key === "Escape" && win.isFullScreen()) {
      event.preventDefault();
      win.setFullScreen(false);
    } else if (input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i")) {
      event.preventDefault();
    }
  });

  let localFallbackStarted = false;
  let hostedAppLoaded = false;
  let initialLoadStarted = false;
  let windowShown = false;
  let navigationRecoveryInProgress = false;
  let recoveryPageShown = false;
  let localAppLoaded = false;
  const fallbackToLocal = reason => {
    if (localFallbackStarted || hostedAppLoaded) return;
    localFallbackStarted = true;
    console.warn("Vivid Cinema hosted origins unavailable; opening bundled offline fallback:", reason);
    if (localOrigin) void win.loadURL(localOrigin + "/home.html").catch(() => {});
  };
  const loadInitialAppPage = () => {
    if (initialLoadStarted || !windowShown || !desktopServicesReady || win.isDestroyed() || !localOrigin) return;
    initialLoadStarted = true;
    if (!net.isOnline()) {
      void win.loadURL(localOrigin + "/my-downloads.html").catch(error => console.warn("Vivid offline library could not be opened:", error?.message || error));
      return;
    }
    // The splash is visible before local setup completes. Only begin the
    // bundled app navigation once both the window and local server are ready.
    console.info("Vivid Cinema loading bundled Windows interface:", localOrigin + "/home.html");
    void win.loadURL(localOrigin + "/home.html").catch(error => {
      console.warn("Vivid bundled app could not be opened:", error?.message || error);
      showAppRecoveryPage(error?.message || "Bundled app startup failed");
    });
  };
  let firstAppPageLoaded = false;
  win.webContents.on("did-finish-load", () => {
    let loadedOrigin;
    try { loadedOrigin = new URL(win.webContents.getURL()).origin; } catch { return; }
    const isHostedApp = loadedOrigin === HOSTED_APP_ORIGIN;
    const isLocalApp = Boolean(localOrigin && loadedOrigin === new URL(localOrigin).origin);
    if (!isHostedApp && !isLocalApp) return;
    if (!firstAppPageLoaded) {
      firstAppPageLoaded = true;
      markStartup("first-app-page-loaded");
    }
    if (isHostedApp) hostedAppLoaded = true;
    if (isLocalApp) localAppLoaded = true;
    navigationRecoveryInProgress = false;
    recoveryPageShown = false;
  });

  const showAppRecoveryPage = reason => {
    if (recoveryPageShown || win.isDestroyed()) return;
    recoveryPageShown = true;
    navigationRecoveryInProgress = false;
    console.error("Vivid Cinema could not recover an app page navigation:", reason);
    const localRetryLink = localOrigin
      ? '<a class="secondary" href="' + localOrigin + '/home.html">Try offline copy</a>'
      : "";
    const recoveryHtml = RECOVERY_HTML.replace("<!--LOCAL_RETRY_LINK-->", localRetryLink);
    const recoveryUrl = localRetryLink
      ? "data:text/html;charset=utf-8," + encodeURIComponent(recoveryHtml)
      : RECOVERY_URL;
    void win.loadURL(recoveryUrl).catch(error => {
      console.error("Vivid Cinema recovery screen failed:", error?.message || error);
    });
  };
  const recoverAppNavigation = (retryUrl, reason) => {
    if (navigationRecoveryInProgress) {
      showAppRecoveryPage(reason);
      return;
    }
    navigationRecoveryInProgress = true;
    recoveryPageShown = false;
    console.warn("Vivid Cinema app page navigation failed; retrying its existing origin:", reason);
    void win.loadURL(retryUrl).catch(error => {
      showAppRecoveryPage(error?.message || reason);
    });
  };

  win.once("ready-to-show", () => {
    markStartup("window-ready-to-show");
    win.setFullScreen(true);
    win.show();
    windowShown = true;
    loadInitialAppPage();
  });
  win.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    let failedOrigin;
    try { failedOrigin = new URL(validatedURL).origin; } catch { return; }
    const isHostedApp = failedOrigin === HOSTED_APP_ORIGIN;
    const isLocalApp = Boolean(localOrigin && failedOrigin === new URL(localOrigin).origin);
    if (!isHostedApp && !isLocalApp) return;

    const reason = errorCode + " " + errorDescription;
    if (isLocalApp && !localAppLoaded) {
      console.warn("Vivid bundled app failed during startup:", reason);
      showAppRecoveryPage(reason);
      return;
    }
    if (isHostedApp && !hostedAppLoaded && !localAppLoaded) {
      if (!localFallbackStarted) fallbackToLocal(reason);
      return;
    }

    recoverAppNavigation(localOrigin + "/home.html", reason);
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    const reason = "renderer process exited (" + (details?.reason || "unknown reason") + ")";
    if (hostedAppLoaded) {
      recoverAppNavigation(localOrigin + "/home.html", reason);
      return;
    }
    if (localOrigin && (localAppLoaded || localFallbackStarted)) {
      recoverAppNavigation(localOrigin + "/home.html", reason);
      return;
    }
    if (!localAppLoaded && localOrigin) {
      void win.loadURL(localOrigin + "/home.html").catch(error => showAppRecoveryPage(error?.message || reason));
      return;
    }
    if (!localFallbackStarted) fallbackToLocal(reason);
    else showAppRecoveryPage(reason);
  });

  win.on("closed", () => {
  });

  win.webContents.setWindowOpenHandler(({ url, referrer }) => {
    try {
      const target = new URL(url);
      const trustedAppSource = isTrustedAppReferrer(referrer?.url);
      const isFirebaseAuthPopup =
        trustedAppSource &&
        target.protocol === "https:" &&
        (target.hostname === "accounts.google.com" || target.hostname === "vivid-cinema.firebaseapp.com");
      if (isFirebaseAuthPopup) {
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            webPreferences: {
              nodeIntegration: false,
              contextIsolation: true,
              sandbox: true,
              webSecurity: true
            }
          }
        };
      }
      if (trustedAppSource) openExternalUrl(target.href);
    } catch { /* Ignore malformed or unsupported URLs. */ }
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    let target;
    try { target = new URL(url); } catch {
      event.preventDefault();
      return;
    }
    const localAppOrigin = localOrigin ? new URL(localOrigin).origin : null;
    if (localAppOrigin && target.origin === localAppOrigin) return;
    if (target.origin === HOSTED_APP_ORIGIN && localOrigin) {
      event.preventDefault();
      const localUrl = localOrigin + target.pathname + target.search + target.hash;
      void win.loadURL(localUrl).catch(error => showAppRecoveryPage(error?.message || "Bundled page navigation failed"));
      return;
    }
    event.preventDefault();
    openExternalUrl(target.href);
  });
  // The splash is self-contained, so it appears immediately without a network request.
  void win.loadURL(LOADING_URL).catch(error => {
    console.error("Vivid Cinema loading splash failed:", error);
    win.maximize();
    win.setFullScreen(true);
    win.show();
    windowShown = true;
    loadInitialAppPage();
  });
  return { loadInitialAppPage };
}

if (hasSingleInstanceLock) {
app.whenReady().then(async () => {
  markStartup("electron-app-ready");
  installApplicationMenu();
  configureAutoUpdates();
  const allowedPermissionOrigins = () => [HOSTED_APP_ORIGIN, localOrigin].filter(Boolean);
  const canGrantPermission = (webContents, permission, requestingUrl) => {
    if (!webContents || webContents.isDestroyed()) return false;
    return isPermissionAllowed({
      permission,
      requestingUrl,
      currentUrl: webContents.getURL(),
      allowedOrigins: allowedPermissionOrigins()
    });
  };
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details = {}) => {
    callback(canGrantPermission(webContents, permission, details.requestingUrl));
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) =>
    canGrantPermission(webContents, permission, requestingOrigin)
  );
  try {
    // Register every renderer-facing IPC and media protocol before opening
    // any renderer window. The splash can then appear while cache/server setup runs.
    configureDownloadEngine();
    configureOfflineMediaProtocol();
    desktopServicesReady = true;
    const initialWindow = createWindow();
    await Promise.all([
      refreshDesktopAssetCacheForVersion().then(() => markStartup("asset-cache-ready")),
      startLocalServer()
    ]);
    markStartup("local-server-ready");
    initialWindow.loadInitialAppPage();
    scheduleUpdateChecks();
  } catch (error) {
    console.error("Vivid Cinema desktop startup failed:", error);
    app.quit();
  }
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
let shutdownStarted = false;
app.on("before-quit", event => {
  localMediaRegistry.clear();
  if ((downloadEngine || nativePlayer) && !shutdownStarted) {
    event.preventDefault(); shutdownStarted = true;
    void (async () => {
      await Promise.allSettled([stopNativePlayer(), downloadEngine?.shutdown()]);
    })().finally(() => {
      if (localServer) localServer.close();
      app.quit();
    });
    return;
  }
  if (localServer) localServer.close();
});
}
