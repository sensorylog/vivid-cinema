import assert from "node:assert/strict";
import test from "node:test";
import { onRequest } from "../../cloudflare/functions/api/downloads/service.js";
import { verifyServiceIdentity } from "./service-identity.mjs";

const secret = "vivid-test-identity-secret-that-is-at-least-32-chars";

test("Firebase-authenticated token action returns the Vivid HTTPS file proxy URL", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("identitytoolkit.googleapis.com")) {
      return new Response(JSON.stringify({ users: [{ localId: "firebase-user-42" }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ token: "a".repeat(43), expiresIn: 600, url: "/v2/file/" + "a".repeat(43) }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  };
  try {
    const request = new Request("https://vivid.example/api/downloads/service", {
      method: "POST",
      headers: {
        Origin: "https://vivid.example",
        Authorization: "Bearer firebase-id-token",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ action: "token", jobId: "00000000-0000-4000-8000-000000000001" })
    });
    const response = await onRequest({
      request,
      env: {
        FIREBASE_WEB_API_KEY: "firebase-web-key",
        VIVID_DOWNLOAD_CONTROL_URL: "https://private-download.example",
        VIVID_DOWNLOAD_IDENTITY_SECRET: secret
      }
    });
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(payload.url, "/api/downloads/file?token=" + "a".repeat(43));
    assert.equal(calls.length, 2);
    const identity = calls[1].init.headers["X-Vivid-Identity"];
    assert.equal(verifyServiceIdentity(identity, secret)?.userId, "firebase-user-42");
    assert.equal(calls[1].init.headers.Authorization, undefined);
    assert.equal(calls[1].init.method, "POST");
    assert.equal(calls[1].url, "https://private-download.example/v2/downloads/00000000-0000-4000-8000-000000000001/token");
    assert.deepEqual(JSON.parse(calls[1].init.body), {});
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects requests without a valid Firebase token before calling the service", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({ error: "invalid token" }), { status: 400 });
  };
  try {
    const request = new Request("https://vivid.example/api/downloads/service", {
      method: "POST",
      headers: { Origin: "https://vivid.example", "Content-Type": "application/json" },
      body: JSON.stringify({ action: "resolve", magnet: "magnet:?xt=urn:btih:" + "a".repeat(40) })
    });
    const response = await onRequest({
      request,
      env: {
        FIREBASE_WEB_API_KEY: "firebase-web-key",
        VIVID_DOWNLOAD_CONTROL_URL: "https://private-download.example",
        VIVID_DOWNLOAD_IDENTITY_SECRET: secret
      }
    });
    assert.equal(response.status, 401);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects cross-origin browser requests", async () => {
  const request = new Request("https://vivid.example/api/downloads/service", {
    method: "POST",
    headers: { Origin: "https://attacker.example" },
    body: "{}"
  });
  const response = await onRequest({ request, env: {} });
  assert.equal(response.status, 403);
});

test("rejects disabled Firebase accounts", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({ users: [{ localId: "disabled-user", disabled: true }] }), { status: 200 });
  };
  try {
    const request = new Request("https://vivid.example/api/downloads/service", {
      method: "POST",
      headers: { Authorization: "Bearer firebase-id-token", "Content-Type": "application/json" },
      body: JSON.stringify({ action: "resolve", magnet: "magnet:?xt=urn:btih:" + "a".repeat(40) })
    });
    const response = await onRequest({
      request,
      env: {
        FIREBASE_WEB_API_KEY: "firebase-web-key",
        VIVID_DOWNLOAD_CONTROL_URL: "https://private-download.example",
        VIVID_DOWNLOAD_IDENTITY_SECRET: secret
      }
    });
    assert.equal(response.status, 401);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("forwards content ID and signed rights grant only after Firebase verification", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("identitytoolkit.googleapis.com")) {
      return new Response(JSON.stringify({ users: [{ localId: "firebase-user-99" }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: "job-1", state: "queued" }), { status: 202 });
  };
  try {
    const request = new Request("https://vivid.example/api/downloads/service", {
      method: "POST",
      headers: {
        Origin: "https://vivid.example",
        Authorization: "Bearer firebase-id-token",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        action: "create",
        magnet: "magnet:?xt=urn:btih:" + "d".repeat(40),
        selectedFileIndex: 2,
        mediaKind: "episode",
        idempotencyKey: "episode-job-99",
        contentId: "series-42-episode-3",
        rightsGrant: "server-signed-grant"
      })
    });
    const response = await onRequest({
      request,
      env: {
        FIREBASE_WEB_API_KEY: "firebase-web-key",
        VIVID_DOWNLOAD_CONTROL_URL: "https://private-download.example",
        VIVID_DOWNLOAD_IDENTITY_SECRET: secret
      }
    });
    assert.equal(response.status, 202);
    assert.equal(calls.length, 2);
    const payload = JSON.parse(calls[1].init.body);
    assert.equal(payload.contentId, "series-42-episode-3");
    assert.equal(payload.rightsGrant, "server-signed-grant");
    assert.equal(payload.selectedFileIndex, 2);
    assert.equal(payload.mediaKind, "episode");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
