import type { Env } from "./env";
import { FREE_LIMITS, LIMITS } from "./lib/limits";
import { readRequestBodyCapped } from "./lib/http";
import { parseTorrent } from "./bittorrent/torrent";
import {
  parseFilesParam,
  parseRangesParam,
  resolveSelection,
  type SelectionInput,
} from "./bittorrent/selection";

import { parseMagnet } from "./bittorrent/magnet";
import { fetchMetadata } from "./bittorrent/metadata";
import { buildTorrentFromInfo } from "./bittorrent/torrent-builder";
import { normalizeTrackerUrls } from "./bittorrent/tracker-url";
import { makePeerId } from "./lib/peer-id";

import { parseByteRange } from "./lib/range";
import { UI_HTML } from "./ui";

export { TorrentSession } from "./do/TorrentSession";
export { StorageQuota } from "./do/StorageQuota";

interface TorrentStatus {
  id: string;
  name: string;
  status: string;
  outputKey: string | null;
  manifestKey: string | null;
  outputDeleted?: boolean;
  expiresAt?: number | null;
  outputBytes: number;
  pieceLength: number;
  pieceCount: number;
  totalLength: number;
  selection?: { ranges: Array<{ start: number; length: number }> };
  media?: { playable: boolean; mime: string | null; path: string | null };
  verifiedBitmap?: string;
  progress: number;
  verifiedBytes: number;
  wantedBytes: number;
  lastError: string | null;
  usage?: { storedBytes: number };
  estimatedCost?: { total: number };
}

interface MagnetRequest {
  magnet?: string;
  trackers?: string[] | string;
  files?: number[];
  ranges?: Array<{ start: number; end: number }>;
  autostart?: boolean;
  freeOnly?: boolean;
  retainHours?: number;
}

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
  "access-control-allow-headers": "authorization,content-type",
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === "/" && request.method === "GET") {
      return new Response(UI_HTML, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    }

    if (url.pathname === "/health/sqlite" && request.method === "GET") {
      const quotaProbe = await env.STORAGE_QUOTA.getByName("account")
        .fetch("https://quota.internal/self-test", { method: "POST" });
      const pieceProbe = await env.TORRENT_SESSION.getByName("__sqlite-runtime-probe__")
        .fetch("https://do.internal/self-test", { method: "POST" });
      const quota = await quotaProbe.json().catch(() => ({ ok: false })) as { ok?: boolean };
      const piece = await pieceProbe.json().catch(() => ({ ok: false })) as { ok?: boolean };
      const apiReady = Boolean(env.API_TOKEN);
      const ok = apiReady && quotaProbe.ok && pieceProbe.ok && quota.ok === true && piece.ok === true;
      return json({
        ok,
        apiReady,
        quota,
        piece,
        transferVerified: false,
        note: "This verifies API configuration and SQLite storage only; it does not verify tracker discovery, peer connectivity, or a torrent transfer."
      }, ok ? 200 : 503);
    }

    if (url.pathname === "/health") {
      return json({ ok: true, apiReady: Boolean(env.API_TOKEN) });
    }

    if (url.pathname === "/api" || url.pathname === "/api/") {
      return json(apiDescription(env));
    }

    if (url.pathname.startsWith("/api/")) {
      if (!env.API_TOKEN) {
        return json({ error: "API_TOKEN must be configured before the API is enabled" }, 503);
      }
      if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
    }

    if (request.method === "GET" && url.pathname === "/api/storage") {
      const response = await env.STORAGE_QUOTA.getByName("account")
        .fetch("https://quota.internal/status");
      if (!response.ok) return json({ error: "SQLite storage quota is unavailable" }, 503);
      const quota = await response.json() as {
        usedBytes?: number; budgetBytes?: number; availableBytes?: number; reservations?: number;
      };
      return json({ backend: "durable-object-sqlite", ...quota });
    }

    try {
      if (request.method === "POST" && url.pathname === "/api/torrents/inspect") {
        return await inspectTorrent(request);
      }

      if (request.method === "POST" && url.pathname === "/api/torrents") {
        return await createTorrent(request, env, url);
      }

      if (request.method === "POST" && url.pathname === "/api/magnets/inspect") {
        return await inspectMagnet(request, env);
      }

      if (request.method === "POST" && url.pathname === "/api/diagnostics/magnet") {
        return await diagnoseMagnet(request);
      }

      if (request.method === "POST" && url.pathname === "/api/magnets") {
        return await createMagnet(request, env);
      }

      const route = parseTorrentRoute(url.pathname);
      if (!route) return json({ error: "not found" }, 404);

      const stub = env.TORRENT_SESSION.getByName(route.id);

      if (request.method === "GET" && !route.action) {
        const suffix = url.searchParams.get("bits") === "1" ? "?bits=1" : "";
        return await stub.fetch(`https://do.internal/status${suffix}`);
      }

      if (request.method === "GET" && route.action === "download") {
        return await downloadObject(stub, request);
      }

      if (request.method === "GET" && route.action === "stream") {
        return await streamObject(stub, env, request);
      }

      if (request.method === "GET" && route.action === "manifest") {
        return await downloadManifest(stub, env);
      }

      if (request.method === "POST" && route.action === "start") {
        return await stub.fetch("https://do.internal/start", { method: "POST" });
      }

      if (request.method === "POST" && route.action === "pause") {
        return await stub.fetch("https://do.internal/pause", { method: "POST" });
      }

      if (request.method === "POST" && route.action === "tick") {
        return await stub.fetch("https://do.internal/tick", { method: "POST" });
      }

      if (request.method === "POST" && route.action === "trackers") {
        const body = await request.text();
        if (!body) return json({ error: "expected a JSON body with tracker URLs" }, 400);
        return await stub.fetch("https://do.internal/trackers", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        });
      }

      if (request.method === "POST" && route.action === "cleanup") {
        return await stub.fetch("https://do.internal/cleanup", { method: "POST" });
      }

      if (request.method === "POST" && route.action === "expire") {
        return await stub.fetch("https://do.internal/expire", { method: "POST" });
      }

      if (request.method === "DELETE" && !route.action) {
        return await stub.fetch("https://do.internal/", { method: "DELETE" });
      }

      return json({ error: "method not allowed" }, 405);
    } catch (error) {
      console.error("worker request failed", error);
      const message = error instanceof Error ? error.message : String(error);
      return json({ error: message }, 400);
    }
  },
} satisfies ExportedHandler<Env>;

// -----------------------------------------------------------------------------
// Torrent creation
// -----------------------------------------------------------------------------

async function inspectTorrent(request: Request): Promise<Response> {
  const bytes = await readRequestBodyCapped(request, LIMITS.maxTorrentBytes);
  if (bytes.length === 0) return json({ error: "request body must be a .torrent file" }, 400);

  const meta = await parseTorrent(bytes);
  return json({
    infoHash: meta.infoHashHex,
    name: meta.name,
    pieceLength: meta.pieceLength,
    pieceCount: meta.pieceCount,
    totalLength: meta.totalLength,
    files: meta.files,
    trackers: meta.trackers,
  });
}

async function createTorrent(request: Request, env: Env, url: URL): Promise<Response> {
  const bytes = await readRequestBodyCapped(request, LIMITS.maxTorrentBytes);
  if (bytes.length === 0) return json({ error: "request body must be a .torrent file" }, 400);

  const meta = await parseTorrent(bytes);
  const selection: SelectionInput = {
    files: parseFilesParam(url.searchParams.get("files")),
    ranges: parseRangesParam(url.searchParams.get("ranges")),
  };
  resolveSelection(meta, selection);

  const extraTrackers = normalizeTrackerUrls(url.searchParams.get("trackers"));
  const torrentKey = `sqlite:${meta.infoHashHex}`;
  const stub = env.TORRENT_SESSION.getByName(meta.infoHashHex);
  const stored = await stub.fetch("https://do.internal/metadata", { method: "POST", body: bytes });
  if (!stored.ok && stored.status !== 409) return stored;
  return await stub.fetch("https://do.internal/init", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: meta.infoHashHex,
      torrentKey,
      selection,
      autostart: url.searchParams.get("start") !== "0",
      freeOnly: url.searchParams.get("freeOnly") !== "0",
      retainHours: Number.parseInt(url.searchParams.get("retainHours") ?? "720", 10) || 720,
      extraTrackers,
    }),
  });
}

async function createMagnet(request: Request, env: Env): Promise<Response> {
  const body = (await request.json()) as MagnetRequest;
  const prepared = await prepareMagnet(body, env);
  const { magnet, meta, trackers } = prepared;

  const selection: SelectionInput = {
    files: body.files,
    ranges: body.ranges,
  };
  resolveSelection(meta, selection);

  const torrentKey = `sqlite:${meta.infoHashHex}`;
  const stub = env.TORRENT_SESSION.getByName(meta.infoHashHex);
  // prepareMagnet has already persisted the verified .torrent metadata. Do not
  // repeat the metadata write or make another tracker/peer lookup here.
  const initialized = await stub.fetch("https://do.internal/init", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: meta.infoHashHex,
      torrentKey,
      selection,
      autostart: body.autostart !== false,
      freeOnly: body.freeOnly !== false,
      retainHours: body.retainHours ?? 720,
      extraTrackers: trackers,
    }),
  });

  const text = await initialized.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = { error: text };
  }
  if (!initialized.ok) return json(data, initialized.status);

  return json({
    ...data,
    magnet: {
      metadataPeer: prepared.metadataPeer ?? null,
      peersDiscovered: prepared.metadataPeers ?? 0,
      cached: !prepared.fetched,
      trackers,
    },
  });
}


/**
 * Run a read-only magnet network diagnostic. Unlike /api/magnets/inspect this
 * deliberately bypasses the metadata cache and never creates a download task.
 * The stage log makes tracker and peer failures visible in one response.
 */
async function diagnoseMagnet(request: Request): Promise<Response> {
  const body = (await request.json()) as MagnetRequest;
  const magnet = parseMagnet(String(body.magnet ?? ""));
  const trackers = normalizeTrackerUrls([
    ...magnet.trackers.slice(0, 3),
    ...normalizeTrackerUrls(body.trackers),
  ]).slice(0, 6);
  if (trackers.length === 0) {
    return json({
      ok: false,
      stage: "input",
      error: "No HTTP(S) trackers supplied. DurableTorrent does not support DHT or UDP trackers.",
      infoHash: magnet.infoHashHex,
      trackers: [],
      logs: [],
    }, 422);
  }

  const logs: string[] = [];
  const startedAt = Date.now();
  try {
    const result = await fetchMetadata({
      infoHash: magnet.infoHash,
      trackers,
      peerId: makePeerId(),
      timeoutMs: 45_000,
      log: (message) => logs.push(message),
    });
    const meta = await parseTorrent(buildTorrentFromInfo(result.infoBytes, trackers));
    return json({
      ok: true,
      stage: "metadata-verified",
      infoHash: magnet.infoHashHex,
      name: meta.name,
      metadataBytes: result.infoBytes.length,
      metadataPeer: `${result.peerHost}:${result.peerPort}`,
      peersDiscovered: result.peerCount,
      trackers,
      elapsedMs: Date.now() - startedAt,
      logs,
      next: "Tracker discovery, TCP peer handshake, BEP 9 metadata retrieval, and SHA-1 verification passed. This diagnostic did not download file pieces or create a torrent task.",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const stage = logs.some((line) => line.includes("tracker"))
      ? logs.some((line) => line.includes("returned") && line.includes("peers"))
        ? "peer-connect-or-metadata"
        : "tracker-announce"
      : "tracker-announce";
    return json({
      ok: false,
      stage,
      infoHash: magnet.infoHashHex,
      trackers,
      elapsedMs: Date.now() - startedAt,
      error: message,
      logs,
      note: "Read-only diagnostic: no torrent task was created and no pieces were downloaded.",
    }, 502);
  }
}

async function inspectMagnet(request: Request, env: Env): Promise<Response> {
  const body = (await request.json()) as MagnetRequest;
  const prepared = await prepareMagnet(body, env);
  const meta = prepared.meta;
  return json({
    infoHash: meta.infoHashHex,
    name: meta.name,
    pieceLength: meta.pieceLength,
    pieceCount: meta.pieceCount,
    totalLength: meta.totalLength,
    files: meta.files,
    trackers: prepared.trackers,
    source: "magnet",
    cached: !prepared.fetched,
  });
}

async function prepareMagnet(body: MagnetRequest, env: Env) {
  const magnet = parseMagnet(String(body.magnet ?? ""));
  // Keep release-supplied announce URLs bounded. The Pages bridge supplies
  // fallback HTTPS trackers after the first three magnet trackers; allowing a
  // long magnet tracker list to occupy all six announce slots would silently
  // discard those fallbacks here.
  const trackers = normalizeTrackerUrls([
    ...magnet.trackers.slice(0, 3),
    ...normalizeTrackerUrls(body.trackers),
  ]);
  const stub = env.TORRENT_SESSION.getByName(magnet.infoHashHex);

  // Inspect and start are separate browser requests. Reuse the verified
  // metadata stored by the inspect request instead of asking a volatile swarm
  // for the exact same metadata a second time.
  const cachedResponse = await stub.fetch("https://do.internal/metadata");
  if (cachedResponse.ok) {
    const torrent = new Uint8Array(await cachedResponse.arrayBuffer());
    const meta = await parseTorrent(torrent);
    if (meta.infoHashHex !== magnet.infoHashHex) {
      throw new Error("cached torrent metadata does not match the requested info hash");
    }
    return {
      magnet,
      trackers: normalizeTrackerUrls([...meta.trackers, ...trackers]),
      meta,
      torrent,
      fetched: false,
      metadataPeer: null,
      metadataPeers: 0,
    };
  }
  if (cachedResponse.status !== 404) {
    const detail = await cachedResponse.text().catch(() => "");
    throw new Error(detail || "Could not read cached torrent metadata.");
  }

  if (trackers.length === 0) {
    throw new Error(
      "magnet has no HTTP(S) tracker; DHT is not available on Workers, so add a tracker URL explicitly",
    );
  }

  const metadata = await fetchMetadata({
    infoHash: magnet.infoHash,
    trackers,
    peerId: makePeerId(),
    timeoutMs: 45_000,
    log: (message) => console.log("[magnet]", message),
  });
  const torrent = buildTorrentFromInfo(metadata.infoBytes, trackers);
  const meta = await parseTorrent(torrent);
  if (meta.infoHashHex !== magnet.infoHashHex) {
    throw new Error("magnet metadata does not match the requested info hash");
  }

  const stored = await stub.fetch("https://do.internal/metadata", {
    method: "POST",
    body: torrent,
  });
  if (!stored.ok && stored.status !== 409) {
    const detail = await stored.text().catch(() => "");
    throw new Error(detail || "Could not persist the verified torrent metadata.");
  }

  return {
    magnet,
    trackers: normalizeTrackerUrls([...meta.trackers, ...trackers]),
    meta,
    torrent,
    fetched: true,
    metadataPeer: `${metadata.peerHost}:${metadata.peerPort}`,
    metadataPeers: metadata.peerCount,
  };
}

// -----------------------------------------------------------------------------
// Task output
// -----------------------------------------------------------------------------

async function downloadObject(stub: DurableObjectStub, request: Request): Promise<Response> {
  const status = await readStatus(stub);
  if (!status || status.status !== "completed") {
    return json({ error: "torrent is not completed yet", status: status?.status ?? "unknown" }, 409);
  }
  if (status.outputDeleted || !status.outputKey) return json({ error: "the output files expired and were deleted" }, 410);
  return sqliteOutputResponse(stub, status, request, false);
}

async function streamObject(stub: DurableObjectStub, _env: Env, request: Request): Promise<Response> {
  const status = await readStatus(stub);
  if (!status) return json({ error: "torrent session not found" }, 404);
  if (!status.media?.playable || !status.media.mime) {
    return json({ error: "selection is not a single complete video or audio file" }, 409);
  }
  if (status.status === "paused" || status.status === "failed") return json({ error: "transfer is not active", status: status.status }, 409);
  return sqliteOutputResponse(stub, status, request, true);
}

async function sqliteOutputResponse(
  stub: DurableObjectStub,
  status: TorrentStatus,
  request: Request,
  inline: boolean,
): Promise<Response> {
  const ranges = status.selection?.ranges ?? [];
  if (!ranges.length) return json({ error: "selected output ranges are missing" }, 409);
  const total = status.outputBytes;
  const parsed = parseByteRange(request.headers.get("range"), total);
  if (parsed.invalid) return new Response(null, { status: 416, headers: { "content-range": `bytes */${total}` } });
  const range = parsed.range;
  const start = range?.start ?? 0;
  const length = range?.length ?? total;
  const end = start + length;
  let cursor = start;
  let pending: Uint8Array | null = null;
  const sourceChunk = async (outputOffset: number): Promise<Uint8Array> => {
    let base = 0;
    let sourceOffset = -1;
    let available = 0;
    for (const selected of ranges) {
      if (outputOffset >= base && outputOffset < base + selected.length) {
        sourceOffset = selected.start + (outputOffset - base);
        available = selected.length - (outputOffset - base);
        break;
      }
      base += selected.length;
    }
    if (sourceOffset < 0) throw new Error("output offset is outside selected ranges");
    const pieceIndex = Math.floor(sourceOffset / status.pieceLength);
    const withinPiece = sourceOffset - pieceIndex * status.pieceLength;
    const take = Math.min(1024 * 1024, available, status.pieceLength - withinPiece);
    const response = await stub.fetch(`https://do.internal/piece?index=${pieceIndex}`);
    if (!response.ok) throw new Error(response.status === 404 ? "selected piece is not yet available" : "SQLite piece read failed");
    const piece = new Uint8Array(await response.arrayBuffer());
    return piece.slice(withinPiece, withinPiece + take);
  };
  const readWithWait = async (offset: number): Promise<Uint8Array> => {
    const deadline = Date.now() + (status.status === "completed" ? 5000 : 30_000);
    while (true) {
      try { return await sourceChunk(offset); }
      catch (error) {
        if (status.status === "completed" || Date.now() >= deadline) throw error;
        await new Promise(resolve => setTimeout(resolve, 300));
      }
    }
  };
  try {
    pending = await readWithWait(cursor);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : String(error) }, 409);
  }
  const first = pending;
  cursor += first.length;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (pending) {
        const chunk = pending; pending = null; controller.enqueue(chunk); return;
      }
      if (cursor >= end) { controller.close(); return; }
      try {
        const chunk = await readWithWait(cursor);
        if (!chunk.length) throw new Error("SQLite returned an empty piece slice");
        cursor += chunk.length;
        controller.enqueue(chunk);
      } catch (error) { controller.error(error); }
    },
  });
  const headers = new Headers({
    "content-type": inline && status.media?.mime ? status.media.mime : "application/octet-stream",
    "accept-ranges": "bytes",
    "cache-control": "private, no-store",
    "content-disposition": inline
      ? inlineContentDisposition(status.media?.path ?? status.name)
      : contentDisposition(status.name),
  });
  headers.set("content-length", String(length));
  if (range) headers.set("content-range", `bytes ${range.start}-${range.end}/${total}`);
  return new Response(body, { status: range ? 206 : 200, headers });
}

async function downloadManifest(stub: DurableObjectStub, _env: Env): Promise<Response> {
  const status = await readStatus(stub);
  if (!status) return json({ error: "torrent session not found" }, 404);
  const manifest = {
    infoHash: status.id,
    name: status.name,
    status: status.status,
    outputBytes: status.outputBytes,
    storage: "Durable Object SQLite verified pieces",
    selection: status.selection?.ranges ?? [],
  };
  return new Response(JSON.stringify(manifest, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${status.id}.manifest.json"`,
      "cache-control": "no-store",
    },
  });
}

async function readStatus(
  stub: DurableObjectStub,
  withBits = false,
): Promise<TorrentStatus | null> {
  const response = await stub.fetch(
    withBits ? "https://do.internal/status?bits=1" : "https://do.internal/status",
  );
  if (!response.ok) return null;
  return (await response.json()) as TorrentStatus;
}

// -----------------------------------------------------------------------------
// Routing / helpers
// -----------------------------------------------------------------------------

function parseTorrentRoute(pathname: string): {
  id: string;
  action:
    | "start"
    | "pause"
    | "tick"
    | "download"
    | "stream"
    | "manifest"
    | "trackers"
    | "cleanup"
    | "expire"
    | null;
} | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length < 3 || parts[0] !== "api" || parts[1] !== "torrents") return null;
  const id = parts[2];
  if (!/^[0-9a-f]{40}$/.test(id)) return null;

  const action = parts.length === 4 ? parts[3] : null;
  if (
    action &&
    ![
      "start",
      "pause",
      "tick",
      "download",
      "stream",
      "manifest",
      "trackers",
      "cleanup",
      "expire",
    ].includes(action)
  ) {
    return null;
  }
  return {
    id,
    action: action as
      | "start"
      | "pause"
      | "tick"
      | "download"
      | "stream"
      | "manifest"
      | "trackers"
      | "cleanup"
      | "expire"
      | null,
  };
}

function authorized(request: Request, env: Env): boolean {
  return (
    Boolean(env.API_TOKEN) && request.headers.get("authorization") === `Bearer ${env.API_TOKEN}`
  );
}

function inlineContentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function apiDescription(env: Env): Record<string, unknown> {
  return {
    name: "durabletorrent",
    description:
      "Outbound-only BitTorrent downloader using Durable Objects and SQLite-backed verified pieces.",
    auth: {
      reads: "public",
      mutations: env.API_TOKEN ? "admin-token" : "open",
    },
    endpoints: {
      "GET /": "drag-and-drop UI",
      "POST /api/torrents/inspect": "parse a .torrent and return its files without creating a task",
      "POST /api/torrents?files=0,2&ranges=0-1048575&trackers=https://...&start=1":
        "upload a .torrent as the raw request body",
      "POST /api/magnets":
        "JSON body { magnet, trackers?, files?, ranges? } — resolves BEP 9 metadata",
      "POST /api/magnets/inspect": "resolve magnet metadata and return its files for selection",
      "POST /api/diagnostics/magnet": "read-only tracker, peer handshake, and BEP 9 metadata diagnostic; JSON body { magnet, trackers? }",
      "GET /api/torrents/:infoHash": "task status and SQLite storage usage",
      "GET /api/torrents/:infoHash?bits=1": "status plus the verified piece bitfield",
      "POST /api/torrents/:infoHash/start": "resume a paused/queued task",
      "POST /api/torrents/:infoHash/pause": "pause scheduling",
      "POST /api/torrents/:infoHash/tick": "run one scheduler cycle immediately (debug)",
      "POST /api/torrents/:infoHash/trackers": "JSON body { urls: [...] } — add HTTP(S) trackers",
      "POST /api/torrents/:infoHash/cleanup": "delete staging objects for a completed transfer",
      "POST /api/torrents/:infoHash/expire": "delete the output and manifest immediately",
      "GET /api/torrents/:infoHash/download": "stream the completed SQLite-backed download",
      "GET /api/torrents/:infoHash/stream": "range-stream a single complete video/audio file",
      "GET /api/torrents/:infoHash/manifest": "download the JSON manifest",
      "DELETE /api/torrents/:infoHash": "delete the session and its SQLite piece data",
    },
    limits: {
      maxTorrentBytes: LIMITS.maxTorrentBytes,
      maxPieces: LIMITS.maxPieces,
      maxFiles: LIMITS.maxFiles,
      maxPieceLength: LIMITS.maxPieceLength,
      maxPeers: LIMITS.maxPeers,
    },
    freeOnly: FREE_LIMITS,
  };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}
