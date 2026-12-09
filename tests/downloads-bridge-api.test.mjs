import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../cloudflare/functions/api/downloads/bridge.js";

const originalFetch = globalThis.fetch;
const magnet = "magnet:?xt=urn:btih:" + "a".repeat(40);

let requestSequence = 1;
function request(method = "GET", body = null, origin = "https://vivid-cinema.pages.dev") {
  const testIp = "198.51.100." + (requestSequence++ % 250 + 1);
  return new Request("https://vivid-cinema.pages.dev/api/downloads/bridge", {
    method,
    headers: {
      "CF-Connecting-IP": testIp,
      ...(origin ? { Origin: origin } : {}),
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
}

test("bridge reports unavailable when no self-hosted bridge is configured", async () => {
  const health = await onRequest({ request: request() });
  assert.deepEqual(await health.json(), { available: false });
  const download = await onRequest({ request: request("POST", { action: "inspect", magnet }) });
  assert.equal(download.status, 503);
});

test("bridge rejects cross-origin requests and invalid actions", async () => {
  const cross = await onRequest({ request: request("GET", null, "https://attacker.example"), env: {} });
  assert.equal(cross.status, 403);
  const invalid = await onRequest({
    request: request("POST", { action: "delete", magnet }),
    env: { VIVID_DOWNLOAD_BRIDGE_URL: "https://bridge.example", VIVID_DOWNLOAD_BRIDGE_TOKEN: "secret" }
  });
  assert.equal(invalid.status, 400);
});

test("bridge health is proxied with the server-side token", async () => {
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://bridge.example/health");
    assert.equal(init.headers.Authorization, "Bearer server-secret");
    return new Response(JSON.stringify({ ok: true, capacity: 2 }), { status: 200 });
  };
  try {
    const response = await onRequest({
      request: request(),
      env: { VIVID_DOWNLOAD_BRIDGE_URL: "https://bridge.example", VIVID_DOWNLOAD_BRIDGE_TOKEN: "server-secret" }
    });
    assert.deepEqual(await response.json(), { available: true, capacity: 2 });
  } finally { globalThis.fetch = originalFetch; }
});

test("bridge validates torrent identifiers and proxies streaming response headers", async () => {
  let sent;
  globalThis.fetch = async (url, init) => {
    sent = { url: String(url), init };
    return new Response("video-bytes", {
      status: 200,
      headers: { "Content-Type": "application/octet-stream", "Content-Length": "11", "Content-Disposition": 'attachment; filename="movie.mkv"' }
    });
  };
  try {
    const env = { VIVID_DOWNLOAD_BRIDGE_URL: "https://bridge.example", VIVID_DOWNLOAD_BRIDGE_TOKEN: "server-secret" };
    const invalid = await onRequest({ request: request("POST", { action: "inspect", magnet: "https://evil.example" }), env });
    assert.equal(invalid.status, 400);
    const response = await onRequest({ request: request("POST", { action: "download", magnet, fileIndexes: [0], filename: "movie.mkv" }), env });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "video-bytes");
    assert.equal(response.headers.get("Content-Length"), "11");
    assert.equal(response.headers.get("Content-Disposition"), 'attachment; filename="movie.mkv"');
    assert.equal(sent.url, "https://bridge.example/v1/download");
    assert.equal(sent.init.headers.Authorization, "Bearer server-secret");
    assert.match(sent.init.headers["X-Vivid-Client-IP"], /^198\.51\.100\./);
    assert.equal(JSON.parse(sent.init.body).magnet, magnet);
  } finally { globalThis.fetch = originalFetch; }
});


test("DurableTorrent bridge creates a protected async task and proxies its lifecycle", async () => {
  const original = globalThis.fetch;
  const hash = "b".repeat(40);
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const parsed = new URL(url);
    calls.push({ url: parsed.href, method: init.method || "GET", headers: init.headers || {}, body: init.body });
    if (parsed.pathname === "/health/sqlite") return new Response(JSON.stringify({ ok: true, quota: { ok: true }, piece: { ok: true } }), { status: 200 });
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer durable-secret");
    if (parsed.pathname === "/api/magnets/inspect") {
      return new Response(JSON.stringify({ files: [{ index: 0, name: "movie.mp4", path: "movie.mp4", length: 11 }] }), { status: 200 });
    }
    if (parsed.pathname === "/api/magnets") {
      const payload = JSON.parse(init.body);
      assert.deepEqual(payload.files, [0]);
      assert.equal(payload.freeOnly, true);
      assert.equal(payload.retainHours, 1);
      return new Response(JSON.stringify({ id: hash, name: "movie", status: "downloading", wantedBytes: 11 }), { status: 200 });
    }
    if (parsed.pathname === "/api/torrents/" + hash && init.method === "DELETE") {
      return new Response(null, { status: 204 });
    }
    if (parsed.pathname === "/api/torrents/" + hash) {
      return new Response(JSON.stringify({ id: hash, status: "completed", verifiedBytes: 11, wantedBytes: 11, progress: 1 }), { status: 200 });
    }
    if (parsed.pathname === "/api/torrents/" + hash + "/download") {
      return new Response("video-bytes", {
        status: 200,
        headers: { "Content-Type": "application/octet-stream", "Content-Length": "11", "Content-Disposition": 'attachment; filename="movie.mp4"' }
      });
    }
    throw new Error("Unexpected DurableTorrent route: " + parsed.pathname);
  };
  try {
    const env = {
      VIVID_DURABLE_TORRENT_URL: "https://durable.example",
      VIVID_DURABLE_TORRENT_TOKEN: "durable-secret"
    };
    const health = await onRequest({ request: request(), env });
    assert.deepEqual(await health.json(), {
      available: true, capacity: 1, transport: "durabletorrent",
      readiness: "api-and-sqlite", transferVerified: false
    });

    const magnetWithTrackers = magnet + "&tr=https%3A%2F%2Fmagnet-tracker-1.example%2Fannounce" +
      "&tr=https%3A%2F%2Fmagnet-tracker-2.example%2Fannounce" +
      "&tr=https%3A%2F%2Fmagnet-tracker-3.example%2Fannounce" +
      "&tr=https%3A%2F%2Fmagnet-tracker-4.example%2Fannounce";
    const inspected = await onRequest({ request: request("POST", { action: "inspect", magnet: magnetWithTrackers }), env });
    assert.equal(inspected.status, 200);
    assert.equal((await inspected.json()).files[0].name, "movie.mp4");
    const inspectPayload = JSON.parse(calls.find(call => call.url.endsWith("/api/magnets/inspect")).body);
    assert.deepEqual(inspectPayload.trackers, [
      "https://magnet-tracker-1.example/announce",
      "https://magnet-tracker-2.example/announce",
      "https://magnet-tracker-3.example/announce",
      "https://tracker.aburaya.live:443/announce",
      "https://track3r.site:443/announce",
      "https://t1.hloli.org:443/announce"
    ]);

    const started = await onRequest({
      request: request("POST", { action: "download", magnet, fileIndexes: [0], title: "Movie" }), env
    });
    assert.equal(started.status, 202);
    assert.deepEqual(await started.json(), {
      async: true, taskId: hash, name: "movie", status: "downloading", wantedBytes: 11
    });

    const status = await onRequest({ request: request("POST", { action: "status", taskId: hash }), env });
    assert.equal((await status.json()).status, "completed");

    const file = await onRequest({ request: request("POST", { action: "fetch", taskId: hash }), env });
    assert.equal(await file.text(), "video-bytes");
    assert.equal(file.headers.get("Content-Disposition"), 'attachment; filename="movie.mp4"');

    const deleted = await onRequest({ request: request("POST", { action: "delete", taskId: hash }), env });
    assert.equal(deleted.status, 204);
    assert(calls.some(call => call.url === "https://durable.example/api/magnets"));
    assert(calls.some(call => call.url === "https://durable.example/api/torrents/" + hash + "/download"));
  } finally {
    globalThis.fetch = original;
  }
});

test("DurableTorrent bridge rejects unsafe task identifiers and cross-origin requests", async () => {
  const env = {
    VIVID_DURABLE_TORRENT_URL: "https://durable.example",
    VIVID_DURABLE_TORRENT_TOKEN: "durable-secret"
  };
  const invalid = await onRequest({ request: request("POST", { action: "status", taskId: "../secret" }), env });
  assert.equal(invalid.status, 400);
  const cross = await onRequest({ request: request("POST", { action: "status", taskId: "b".repeat(40) }, "https://attacker.example"), env });
  assert.equal(cross.status, 403);
});
