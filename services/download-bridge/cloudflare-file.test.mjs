import assert from "node:assert/strict";
import test from "node:test";
import { onRequest } from "../../cloudflare/functions/api/downloads/file.js";

test("proxies Range and HEAD requests without exposing the control-plane host", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(null, {
      status: 206,
      headers: {
        "Content-Length": "10",
        "Content-Range": "bytes 10-19/100",
        "Content-Disposition": 'attachment; filename="movie.mkv"',
        "Accept-Ranges": "bytes"
      }
    });
  };
  try {
    const token = "b".repeat(43);
    const request = new Request("https://vivid.example/api/downloads/file?token=" + token, {
      method: "GET",
      headers: { Origin: "https://vivid.example", Range: "bytes=10-19" }
    });
    const response = await onRequest({
      request,
      env: { VIVID_DOWNLOAD_CONTROL_URL: "https://private-download.example" }
    });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("Content-Range"), "bytes 10-19/100");
    assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
    assert.equal(calls[0].url, "https://private-download.example/v2/file/" + token);
    assert.equal(calls[0].init.headers.get("Range"), "bytes=10-19");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects invalid delivery tokens before contacting the service", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return new Response(null, { status: 200 }); };
  try {
    const request = new Request("https://vivid.example/api/downloads/file?token=short");
    const response = await onRequest({
      request,
      env: { VIVID_DOWNLOAD_CONTROL_URL: "https://private-download.example" }
    });
    assert.equal(response.status, 400);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
