const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

function json(status, payload) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function signIdentity(userId, secret) {
  const now = Math.floor(Date.now() / 1000);
  const payload = base64url(new TextEncoder().encode(JSON.stringify({
    iss: "vivid-cinema-edge",
    aud: "vivid-download-control-plane",
    sub: userId,
    iat: now,
    exp: now + 60,
    jti: base64url(crypto.getRandomValues(new Uint8Array(24)))
  })));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return payload + "." + base64url(new Uint8Array(signature));
}

async function verifiedFirebaseUser(request, env) {
  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  const apiKey = String(env?.FIREBASE_WEB_API_KEY || env?.FIREBASE_API_KEY || "");
  if (!token || token.length > 8192 || !apiKey) return null;
  const response = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(apiKey), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken: token }),
    cache: "no-store"
  }).catch(() => null);
  if (!response?.ok) return null;
  const payload = await response.json().catch(() => null);
  const user = payload?.users?.[0];
  const userId = user?.localId;
  if (user?.disabled === true) return null;
  return typeof userId === "string" && userId.length > 0 && userId.length <= 160 ? userId : null;
}

function controlConfig(env) {
  const secret = String(env?.VIVID_DOWNLOAD_IDENTITY_SECRET || "");
  let base;
  try { base = new URL(String(env?.VIVID_DOWNLOAD_CONTROL_URL || "")); } catch { return null; }
  if (base.protocol !== "https:" || base.username || base.password || secret.length < 32) return null;
  return { base, secret };
}

export async function onRequest({ request, env }) {
  if (request.method !== "POST") return json(405, { error: "Method not allowed." });
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json(403, { error: "Cross-origin requests are not allowed." });
  const config = controlConfig(env);
  if (!config) return json(503, { error: "The download service is not configured." });

  const userId = await verifiedFirebaseUser(request, env);
  if (!userId) return json(401, { error: "Sign in to Vivid before starting a download." });

  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > 24_000) return json(413, { error: "Download request is too large." });
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 24_000) return json(413, { error: "Download request is too large." });
    body = JSON.parse(raw || "{}");
  } catch {
    return json(400, { error: "A valid download request is required." });
  }

  let route, payload;
  switch (body?.action) {
    case "resolve":
      route = "/v2/resolve";
      payload = { magnet: String(body.magnet || "") };
      break;
    case "create":
      route = "/v2/downloads";
      payload = {
        magnet: String(body.magnet || ""),
        selectedFileIndex: body.selectedFileIndex,
        mediaKind: body.mediaKind,
        idempotencyKey: String(body.idempotencyKey || ""),
        contentId: String(body.contentId || ""),
        rightsGrant: String(body.rightsGrant || "")
      };
      break;
    case "status":
      route = "/v2/downloads/" + encodeURIComponent(String(body.jobId || ""));
      payload = null;
      break;
    case "cancel":
      route = "/v2/downloads/" + encodeURIComponent(String(body.jobId || "")) + "/cancel";
      payload = {};
      break;
    case "token":
      route = "/v2/downloads/" + encodeURIComponent(String(body.jobId || "")) + "/token";
      payload = {};
      break;
    default:
      return json(400, { error: "Invalid download action." });
  }

  const method = body.action === "status" ? "GET" : "POST";
  const identity = await signIdentity(userId, config.secret);
  try {
    const upstream = await fetch(new URL(route, config.base), {
      method,
      headers: {
        Accept: "application/json",
        "X-Vivid-Identity": identity,
        ...(payload === null ? {} : { "Content-Type": "application/json" })
      },
      ...(payload === null ? {} : { body: JSON.stringify(payload) }),
      redirect: "manual",
      cache: "no-store",
      signal: request.signal
    });
    if (body.action === "token" && upstream.ok) {
      const payload = await upstream.json().catch(() => null);
      if (!payload || typeof payload.token !== "string") {
        return json(502, { error: "The download service returned an invalid delivery token." });
      }
      payload.url = "/api/downloads/file?token=" + encodeURIComponent(payload.token);
      return new Response(JSON.stringify(payload), { status: upstream.status, headers: JSON_HEADERS });
    }
    const headers = new Headers(JSON_HEADERS);
    const contentType = upstream.headers.get("Content-Type");
    if (contentType) headers.set("Content-Type", contentType);
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return json(503, { error: "The download service is temporarily unavailable." });
  }
}
