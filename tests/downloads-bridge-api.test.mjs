import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../cloudflare/functions/api/downloads/bridge.js";

const originalFetch = globalThis.fetch;
const magnet = "magnet:?xt=urn:btih:" + "a".repeat(40);

function request(method = "GET", body = null, origin = "https://vivid-cinema.pages.dev") {
  return new Request("https://vivid-cinema.pages.dev/api/downloads/bridge", {
    method,
    headers: {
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
    assert.equal(sent.init.headers["X-Vivid-Client-IP"], "unknown");
    assert.equal(JSON.parse(sent.init.body).magnet, magnet);
  } finally { globalThis.fetch = originalFetch; }
});
