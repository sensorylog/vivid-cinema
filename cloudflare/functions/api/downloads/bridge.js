const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};
const windows = new Map();
// Current HTTPS-only public tracker candidates. UDP trackers are deliberately
// excluded because the Workers runtime implementation only supports HTTP(S).
// This list is a fallback, not a guarantee that any tracker or swarm is online.
const DEFAULT_HTTP_TRACKERS = [
  "https://tracker.aburaya.live:443/announce",
  "https://track3r.site:443/announce",
  "https://t1.hloli.org:443/announce",
  "https://tracker.pmman.tech:443/announce",
  "https://ht.therarbg.to:443/announce",
  "https://tracker.nekomi.cn:443/announce"
];

function json(status, payload) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}
function allowedOrigin(request) {
  const origin = request.headers.get("Origin");
  return !origin || origin === new URL(request.url).origin;
}
function takeLimit(key, action) {
  const now = Date.now();
  const limit = action === "download" || action === "fetch" ? 3
    : action === "status" ? 24 : action === "delete" ? 8 : 12;
  const current = windows.get(key);
  if (current && now - current.startedAt < 60_000 && current.count >= limit) return false;
  windows.set(key, current && now - current.startedAt < 60_000
    ? { startedAt: current.startedAt, count: current.count + 1 }
    : { startedAt: now, count: 1 });
  if (windows.size > 3000) {
    for (const [id, value] of windows) if (now - value.startedAt > 60_000) windows.delete(id);
  }
  return true;
}
function safeServiceConfig(urlValue, tokenValue) {
  const token = String(tokenValue || "");
  let base;
  try { base = new URL(String(urlValue || "")); } catch { return null; }
  if (base.protocol !== "https:" || !token || base.username || base.password) return null;
  return { base, token };
}
function nodeBridgeConfig(env) {
  return safeServiceConfig(env?.VIVID_DOWNLOAD_BRIDGE_URL, env?.VIVID_DOWNLOAD_BRIDGE_TOKEN);
}
function durableTorrentConfig(env) {
  return safeServiceConfig(env?.VIVID_DURABLE_TORRENT_URL, env?.VIVID_DURABLE_TORRENT_TOKEN);
}
function httpTrackersFor(magnet) {
  const trackers = [];
  try {
    const params = new URLSearchParams(String(magnet || "").split("?")[1] || "");
    for (const value of params.getAll("tr")) {
      try {
        const url = new URL(value);
        if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) trackers.push(url.href);
      } catch {}
    }
  } catch {}
  // Reserve half of the announce budget for known fallback candidates so a
  // magnet containing six stale trackers cannot crowd them all out.
  return [...new Set([...trackers.slice(0, 3), ...DEFAULT_HTTP_TRACKERS.slice(0, 3)])].slice(0, 6);
}
async function forward(config, path, init = {}, clientIp = "") {
  return fetch(new URL(path, config.base), {
    ...init,
    redirect: "manual",
    headers: {
      ...(init.headers || {}),
      Authorization: "Bearer " + config.token,
      ...(clientIp ? { "X-Vivid-Client-IP": clientIp } : {})
    }
  });
}
function validMagnet(magnet) {
  return /^magnet:\?/i.test(magnet) &&
    /(?:^|[&?])xt=urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})(?:&|$)/i.test(magnet.slice(magnet.indexOf("?")));
}
function validTaskId(value) {
  return /^[a-f0-9]{40}$/i.test(String(value || ""));
}
async function durableResponse(config, path, init, ip) {
  try {
    const upstream = await forward(config, path, { ...init }, ip);
    const headers = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    for (const name of ["Content-Type", "Content-Length", "Content-Disposition", "ETag", "Accept-Ranges", "Content-Range"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return json(503, { error: "The Cloudflare-native transfer service is temporarily unavailable." });
  }
}
async function nodeBridgeResponse(config, action, body, signal, ip) {
  const magnet = String(body?.magnet || "");
  if (!validMagnet(magnet)) return json(400, { error: "The selected release is invalid." });
  const payload = {
    magnet,
    fileIndexes: Array.isArray(body?.fileIndexes) ? body.fileIndexes.slice(0, 150) : [],
    filename: String(body?.filename || "").slice(0, 180),
    title: String(body?.title || "").slice(0, 180)
  };
  if (action === "download" && !payload.fileIndexes.length) {
    return json(400, { error: "Choose a file to download." });
  }
  try {
    const upstream = await forward(config, "/v1/" + action, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: action === "inspect" ? "application/json" : "*/*" },
      body: JSON.stringify(payload),
      signal
    }, ip);
    const headers = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    for (const name of ["Content-Type", "Content-Length", "Content-Disposition"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return json(503, { error: "The enhanced download service is temporarily unavailable." });
  }
}
export async function onRequest({ request, env }) {
  if (!allowedOrigin(request)) return json(403, { error: "Cross-origin download requests are not allowed." });
  const durable = durableTorrentConfig(env);
  const node = nodeBridgeConfig(env);

  if (request.method === "GET") {
    if (durable) {
      try {
        const response = await fetch(new URL("/health/sqlite", durable.base), { cache: "no-store" });
        const health = response.ok ? await response.json() : null;
        if (health?.ok === true) {
          return json(200, {
            available: true,
            capacity: 1,
            transport: "durabletorrent",
            readiness: "api-and-sqlite",
            transferVerified: false
          });
        }
      } catch {}
    }
    if (!node) return json(200, { available: false });
    try {
      const response = await forward(node, "/health", { method: "GET", signal: request.signal });
      if (!response.ok) return json(200, { available: false });
      const health = await response.json();
      return json(200, { available: health?.ok === true, capacity: Number(health?.capacity) || 0 });
    } catch {
      return json(200, { available: false });
    }
  }

  if (request.method !== "POST") return json(405, { error: "Method not allowed." });
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > 20_000) return json(413, { error: "Download request is too large." });
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 20_000) return json(413, { error: "Download request is too large." });
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: "A valid download request is required." });
  }
  const action = body?.action;
  if (!["inspect", "download", "status", "fetch", "delete"].includes(action)) {
    return json(400, { error: "Invalid download action." });
  }
  if (!takeLimit(ip, action)) return json(429, { error: "Too many download attempts. Please wait a moment." });
  if (body?.forceNode === true) {
    if (!node) return json(503, { error: "The fallback torrent service is not configured." });
    if (!["inspect", "download"].includes(action)) return json(400, { error: "This fallback action is unavailable." });
    return nodeBridgeResponse(node, action, body, request.signal, ip);
  }

  if (durable) {
    if (["inspect", "download"].includes(action) && !validMagnet(String(body?.magnet || ""))) {
      return json(400, { error: "The selected release is invalid." });
    }
    if (["status", "fetch", "delete"].includes(action) && !validTaskId(body?.taskId)) {
      return json(400, { error: "The transfer identifier is invalid." });
    }
    const signal = request.signal;
    if (action === "inspect") {
      const response = await durableResponse(durable, "/api/magnets/inspect", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ magnet: body.magnet, trackers: httpTrackersFor(body.magnet) }), signal
      }, ip);
      return response.ok || !node ? response : nodeBridgeResponse(node, "inspect", body, signal, ip);
    }
    if (action === "download") {
      const indexes = Array.isArray(body?.fileIndexes) ? [...new Set(body.fileIndexes.map(Number))] : [];
      if (!indexes.length || indexes.length > 150 || indexes.some(index => !Number.isInteger(index) || index < 0)) {
        return json(400, { error: "Choose one or more valid media files." });
      }
      const upstream = await durableResponse(durable, "/api/magnets", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          magnet: body.magnet, trackers: httpTrackersFor(body.magnet), files: indexes,
          autostart: true, freeOnly: true, retainHours: 1
        }), signal
      }, ip);
      if (!upstream.ok) return node ? nodeBridgeResponse(node, "download", body, signal, ip) : upstream;
      let task;
      try { task = await upstream.json(); } catch { return json(502, { error: "The transfer service returned an invalid task." }); }
      if (!validTaskId(task?.id || task?.infoHash)) return json(502, { error: task?.error || "The transfer service did not create a valid task." });
      return json(202, {
        async: true, taskId: task.id || task.infoHash, name: task.name || body.title || "Vivid Cinema download",
        status: task.status || "queued", wantedBytes: task.wantedBytes || task.outputBytes || 0
      });
    }
    if (action === "status") {
      return durableResponse(durable, "/api/torrents/" + body.taskId, { method: "GET", signal }, ip);
    }
    if (action === "fetch") {
      return durableResponse(durable, "/api/torrents/" + body.taskId + "/download", { method: "GET", signal }, ip);
    }
    return durableResponse(durable, "/api/torrents/" + body.taskId, { method: "DELETE", signal }, ip);
  }

  if (!node) return json(503, { error: "The enhanced download service is not configured yet." });
  if (!["inspect", "download"].includes(action)) return json(400, { error: "This transfer action is unavailable." });
  return nodeBridgeResponse(node, action, body, request.signal, ip);
}
