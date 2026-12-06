const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};
const windows = new Map();

function json(status, payload) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}
function allowedOrigin(request) {
  const origin = request.headers.get("Origin");
  return !origin || origin === new URL(request.url).origin;
}
function takeLimit(key, action) {
  const now = Date.now();
  const limit = action === "download" ? 3 : 12;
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
function bridgeConfig(env) {
  const token = String(env?.VIVID_DOWNLOAD_BRIDGE_TOKEN || "");
  let base;
  try { base = new URL(String(env?.VIVID_DOWNLOAD_BRIDGE_URL || "")); } catch { return null; }
  if (base.protocol !== "https:" || !token || base.username || base.password) return null;
  return { base, token };
}
async function forward(config, path, init, clientIp = "") {
  return fetch(new URL(path, config.base), {
    ...init,
    redirect: "manual",
    headers: {
      ...(init?.headers || {}),
      Authorization: "Bearer " + config.token,
      ...(clientIp ? { "X-Vivid-Client-IP": clientIp } : {})
    }
  });
}
export async function onRequest({ request, env }) {
  if (!allowedOrigin(request)) return json(403, { error: "Cross-origin download requests are not allowed." });
  const config = bridgeConfig(env);
  if (request.method === "GET") {
    if (!config) return json(200, { available: false });
    try {
      const response = await forward(config, "/health", { method: "GET", signal: request.signal });
      if (!response.ok) return json(200, { available: false });
      const health = await response.json();
      return json(200, { available: health?.ok === true, capacity: Number(health?.capacity) || 0 });
    } catch {
      return json(200, { available: false });
    }
  }
  if (request.method !== "POST") return json(405, { error: "Method not allowed." });
  if (!config) return json(503, { error: "The enhanced download service is not configured yet." });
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
  if (!["inspect", "download"].includes(action)) return json(400, { error: "Invalid download action." });
  if (!takeLimit(ip, action)) return json(429, { error: "Too many download attempts. Please wait a moment." });
  const magnet = String(body?.magnet || "");
  if (!/^magnet:\?/i.test(magnet) || !/(?:^|[&?])xt=urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})(?:&|$)/i.test(magnet.slice(magnet.indexOf("?")))) {
    return json(400, { error: "The selected release is invalid." });
  }
  const payload = {
    magnet,
    fileIndexes: Array.isArray(body?.fileIndexes) ? body.fileIndexes.slice(0, 150) : [],
    filename: String(body?.filename || "").slice(0, 180),
    title: String(body?.title || "").slice(0, 180)
  };
  if (action === "download" && !payload.fileIndexes.length) return json(400, { error: "Choose a file to download." });
  try {
    const upstream = await forward(config, "/v1/" + action, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: action === "inspect" ? "application/json" : "*/*" },
      body: JSON.stringify(payload),
      signal: request.signal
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
