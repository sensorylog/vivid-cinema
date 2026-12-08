import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../cloudflare/functions/api/downloads/bridge.js";

const originalFetch = globalThis.fetch;
const magnet = "magnet:?xt=urn:btih:" + "c".repeat(40);

test("anonymous visitor can inspect and enqueue a DurableTorrent download", async () => {
  const upstreamCalls = [];
  globalThis.fetch = async (url, init = {}) => {
    const parsed = new URL(url);
    upstreamCalls.push({ path: parsed.pathname, headers: new Headers(init.headers), body: init.body });
    if (parsed.pathname === "/api/magnets/inspect") {
      return new Response(JSON.stringify({
        files: [{ index: 0, name: "permitted-test-video.mp4", path: "permitted-test-video.mp4", length: 4096 }]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (parsed.pathname === "/api/magnets") {
      return new Response(JSON.stringify({
        id: "d".repeat(40), name: "permitted-test-video.mp4", status: "downloading", wantedBytes: 4096
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    throw new Error("Unexpected upstream request: " + parsed.pathname);
  };

  const env = {
    VIVID_DURABLE_TORRENT_URL: "https://durable.example",
    VIVID_DURABLE_TORRENT_TOKEN: "server-side-secret"
  };
  const makeRequest = (body, ip) => new Request("https://vivid-cinema.pages.dev/api/downloads/bridge", {
    method: "POST",
    headers: {
      Origin: "https://vivid-cinema.pages.dev",
      "CF-Connecting-IP": ip,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });

  try {
    // Deliberately no Authorization header, Firebase ID token, or Vivid session.
    const inspect = await onRequest({
      request: makeRequest({ action: "inspect", magnet }, "198.51.100.81"),
      env
    });
    assert.equal(inspect.status, 200);
    assert.equal((await inspect.json()).files[0].index, 0);

    const create = await onRequest({
      request: makeRequest({
        action: "download",
        magnet,
        fileIndexes: [0],
        filename: "permitted-test-video.mp4",
        title: "Permitted test video"
      }, "198.51.100.82"),
      env
    });
    assert.equal(create.status, 202);
    const task = await create.json();
    assert.equal(task.async, true);
    assert.equal(task.taskId, "d".repeat(40));

    assert.equal(upstreamCalls.length, 2);
    for (const call of upstreamCalls) {
      assert.equal(call.headers.get("Authorization"), "Bearer server-side-secret");
    }
    const createPayload = JSON.parse(upstreamCalls[1].body);
    assert.deepEqual(createPayload.files, [0]);
    assert.equal(createPayload.freeOnly, true);
    assert.equal(createPayload.retainHours, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
