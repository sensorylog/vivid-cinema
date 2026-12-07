import http from "node:http";
import path from "node:path";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { Pool } from "pg";
import { GopeedClient } from "./gopeed-client.mjs";
import { DownloadControlPlane, DownloadControlPlaneError } from "./download-control-plane.mjs";
import { verifyServiceIdentity } from "./service-identity.mjs";
import { parseByteRange } from "./http-range.mjs";

const PORT = Math.max(1, Math.min(65535, Number(process.env.PORT) || 8788));
const IDENTITY_SECRET = String(process.env.VIVID_DOWNLOAD_IDENTITY_SECRET || "");
const STORAGE_ROOT = path.resolve(process.env.DOWNLOAD_STORAGE_ROOT || "/app/Downloads/vivid");
const MAX_BODY_BYTES = 32 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_ACTIVE_DELIVERY_STREAMS = Math.max(1, Math.min(8, Number(process.env.MAX_ACTIVE_DELIVERY_STREAMS) || 2));
let activeDeliveryStreams = 0;

if (IDENTITY_SECRET.length < 32) throw new Error("VIVID_DOWNLOAD_IDENTITY_SECRET must be at least 32 characters.");
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");

const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Math.max(2, Math.min(20, Number(process.env.DB_POOL_MAX) || 8)),
  ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: true } : undefined
});
const gopeed = new GopeedClient({
  baseUrl: process.env.GOPEED_API_URL || "http://gopeed:9999",
  token: process.env.GOPEED_API_TOKEN
});
const control = new DownloadControlPlane({
  db,
  gopeed,
  storageRoot: STORAGE_ROOT,
  maxMoviePerDay: process.env.MAX_MOVIES_PER_DAY || 1,
  maxEpisodesPerDay: process.env.MAX_EPISODES_PER_DAY || 3,
  maxTotalPerDay: process.env.MAX_DOWNLOADS_PER_DAY || 4,
  maxActivePerUser: process.env.MAX_ACTIVE_DOWNLOADS_PER_USER || 2,
  maxActiveGlobal: process.env.MAX_ACTIVE_DOWNLOADS_GLOBAL || 3,
  retentionHours: process.env.DOWNLOAD_RETENTION_HOURS || 6,
  maxTaskHours: process.env.MAX_TASK_HOURS || 48,
  rightsSecret: process.env.VIVID_DOWNLOAD_RIGHTS_SECRET,
  allowedSourceIds: String(process.env.VIVID_AUTHORIZED_TORRENT_SOURCES || "").split(",").map(value => value.trim()).filter(Boolean)
});

function json(res, status, body, headers = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers
  });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new DownloadControlPlaneError("Request body is too large.", 413, "body-too-large");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); }
  catch { throw new DownloadControlPlaneError("A valid JSON body is required.", 400, "invalid-json"); }
}

async function authenticate(req) {
  const assertion = String(req.headers["x-vivid-identity"] || "");
  const claims = verifyServiceIdentity(assertion, IDENTITY_SECRET);
  if (!claims) throw new DownloadControlPlaneError("A verified Vivid account is required.", 401, "unauthorized");
  const inserted = await db.query(
    "INSERT INTO vivid_download_identity_nonces (nonce, owner_id, expires_at) VALUES ($1,$2,to_timestamp($3)) ON CONFLICT DO NOTHING RETURNING nonce",
    [claims.nonce, claims.userId, claims.expiresAt]
  );
  if (!inserted.rows.length) throw new DownloadControlPlaneError("This service identity assertion has already been used.", 401, "replayed-identity");
  return claims.userId;
}

async function enforceUserRateLimit(ownerId, action) {
  const limits = { resolve: 12, create: 4, status: 60, cancel: 10, token: 10 };
  const limit = limits[action];
  if (!limit) return;
  const now = Date.now();
  const windowStart = new Date(now - (now % 60_000));
  const result = await db.query(
    `INSERT INTO vivid_download_rate_limits (owner_id, action, window_start, request_count)
     VALUES ($1,$2,$3,1)
     ON CONFLICT (owner_id, action, window_start)
     DO UPDATE SET request_count = vivid_download_rate_limits.request_count + 1
     RETURNING request_count`,
    [ownerId, action, windowStart]
  );
  if (result.rows[0].request_count > limit) {
    throw new DownloadControlPlaneError("Too many download requests. Please wait a moment.", 429, "rate-limit-exceeded");
  }
}

function contentDisposition(name) {
  const safe = String(name || "Vivid-Cinema-download").replace(/[\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 160) || "Vivid-Cinema-download";
  const ascii = safe.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return "attachment; filename=\"" + ascii + "\"; filename*=UTF-8''" + encodeURIComponent(safe);
}


async function serveFile(req, res, token) {
  const found = await control.findDelivery(token);
  if (!found) return json(res, 404, { error: "Download link is invalid or expired." });
  const { row, file } = found;
  if (req.method !== "HEAD" && activeDeliveryStreams >= MAX_ACTIVE_DELIVERY_STREAMS) {
    return json(res, 429, { error: "The download service is serving its maximum number of files. Try again shortly." }, { "Retry-After": "10" });
  }
  const range = parseByteRange(req.headers.range, file.size);
  if (range === false) {
    res.writeHead(416, {
      "Content-Range": "bytes */" + file.size,
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store"
    });
    return res.end();
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : file.size - 1;
  const length = end - start + 1;
  res.writeHead(range ? 206 : 200, {
    "Content-Type": "application/octet-stream",
    "Content-Length": String(length),
    "Content-Disposition": contentDisposition(row.file_name),
    "Accept-Ranges": "bytes",
    ...(range ? { "Content-Range": "bytes " + start + "-" + end + "/" + file.size } : {}),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  });
  if (req.method === "HEAD") return res.end();
  const stream = createReadStream(file.path, { start, end });
  activeDeliveryStreams += 1;
  let released = false;
  const release = () => { if (!released) { released = true; activeDeliveryStreams = Math.max(0, activeDeliveryStreams - 1); } };
  stream.once("close", release);
  stream.once("error", release);
  res.once("finish", release);
  stream.on("error", () => { if (!res.headersSent) json(res, 500, { error: "Unable to read the completed download." }); else res.destroy(); });
  req.on("aborted", () => stream.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

async function handle(req, res) {
  const url = new URL(req.url || "/", "http://localhost");
  if (req.method === "GET" && url.pathname === "/health") {
    try {
      await db.query("SELECT 1");
      return json(res, 200, { ok: true, service: "vivid-download-control-plane" });
    } catch {
      return json(res, 503, { ok: false, service: "vivid-download-control-plane" });
    }
  }

  const fileMatch = /^\/v2\/file\/([A-Za-z0-9_-]{32,128})$/.exec(url.pathname);
  if (fileMatch && ["GET", "HEAD"].includes(req.method)) return serveFile(req, res, fileMatch[1]);

  const ownerId = await authenticate(req);
  let rateAction = null;
  if (req.method === "POST" && url.pathname === "/v2/resolve") rateAction = "resolve";
  if (req.method === "POST" && url.pathname === "/v2/downloads") rateAction = "create";
  if (req.method === "GET" && /^\/v2\/downloads\/[0-9a-f-]{36}$/i.test(url.pathname)) rateAction = "status";
  if (req.method === "POST" && /^\/v2\/downloads\/[0-9a-f-]{36}\/cancel$/i.test(url.pathname)) rateAction = "cancel";
  if (req.method === "POST" && /^\/v2\/downloads\/[0-9a-f-]{36}\/token$/i.test(url.pathname)) rateAction = "token";
  if (rateAction) await enforceUserRateLimit(ownerId, rateAction);
  if (req.method === "POST" && url.pathname === "/v2/resolve") {
    const body = await readJson(req);
    return json(res, 200, await control.resolve(ownerId, body.magnet));
  }
  if (req.method === "POST" && url.pathname === "/v2/downloads") {
    const body = await readJson(req);
    const job = await control.create(ownerId, body);
    return json(res, 202, job);
  }
  const match = /^\/v2\/downloads\/([0-9a-f-]{36})(?:\/(cancel|token))?$/.exec(url.pathname);
  if (match && UUID.test(match[1])) {
    const [, id, action] = match;
    if (req.method === "GET" && !action) return json(res, 200, await control.get(ownerId, id));
    if (req.method === "POST" && action === "cancel") return json(res, 200, await control.cancel(ownerId, id));
    if (req.method === "POST" && action === "token") return json(res, 200, await control.issueDeliveryToken(ownerId, id));
  }
  return json(res, 404, { error: "Not found." });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(error => {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    const code = String(error?.code || "download-service-error");
    const message = status >= 500 && !(error instanceof DownloadControlPlaneError)
      ? "The download service is temporarily unavailable."
      : String(error?.message || "Request failed.").slice(0, 240);
    if (!res.headersSent) json(res, status, { error: message, code });
    else res.destroy();
  });
});
server.requestTimeout = 30_000;
server.headersTimeout = 10_000;

await mkdir(STORAGE_ROOT, { recursive: true, mode: 0o700 });
await db.query(await readFile(new URL("./migrations/001_download_jobs.sql", import.meta.url), "utf8"));
await control.initialize();
server.listen(PORT, "0.0.0.0", () => process.stdout.write("Vivid download control plane listening on " + PORT + "\n"));

const maintenance = setInterval(async () => {
  await db.query("DELETE FROM vivid_download_identity_nonces WHERE expires_at < NOW()").catch(() => {});
  await db.query("DELETE FROM vivid_download_rights_nonces WHERE expires_at < NOW()").catch(() => {});
  await db.query("DELETE FROM vivid_download_rate_limits WHERE window_start < NOW() - INTERVAL '2 days'").catch(() => {});
  await control.reconcileActiveJobs().catch(() => {});
  await control.cleanupExpiredJobs().catch(() => {});
}, 30_000);
maintenance.unref();

async function shutdown() {
  clearInterval(maintenance);
  server.close();
  await db.end();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
