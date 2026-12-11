import test from "node:test";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { isValidOfflineMagnetUri, parseOfflineContentIdentity } from "../cloudflare/functions/lib/offline-content-identity.js";

test("offline content identities cover movies, series, seasons and individual episodes", () => {
  assert.deepEqual(parseOfflineContentIdentity("movie:550"), {
    mediaType: "movie", tmdbId: "550", season: null, episode: null
  });
  assert.deepEqual(parseOfflineContentIdentity("tv:1399"), {
    mediaType: "tv", tmdbId: "1399", season: null, episode: null
  });
  assert.deepEqual(parseOfflineContentIdentity("tv:1399:s1"), {
    mediaType: "tv", tmdbId: "1399", season: 1, episode: null
  });
  assert.deepEqual(parseOfflineContentIdentity("tv:1399:s1:e2"), {
    mediaType: "tv", tmdbId: "1399", season: 1, episode: 2
  });
  assert.deepEqual(parseOfflineContentIdentity("tv:1399:s0:e1"), {
    mediaType: "tv", tmdbId: "1399", season: 0, episode: 1
  });
});

test("offline content identities reject malformed or out-of-range season and episode keys", () => {
  for (const value of [
    "", "movie:550:s1", "tv:1399:e2", "tv:1399:s1:e0",
    "tv:1399:s1000", "tv:1399:s1:e1000", "tv:1399:s1:e2:extra",
    "movie:abc", "tv:1399/../../other"
  ]) assert.equal(parseOfflineContentIdentity(value), null, value);
});

test("provider torrent releases require a valid info hash and safe tracker URLs, not an HTTP host allowlist", () => {
  assert.equal(isValidOfflineMagnetUri("magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"), true);
  assert.equal(isValidOfflineMagnetUri("magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&tr=udp%3A%2F%2Ftracker.example%3A1337%2Fannounce"), true);
  assert.equal(isValidOfflineMagnetUri("magnet:?xt=urn:btmh:1220" + "a".repeat(64)), true);
  assert.equal(isValidOfflineMagnetUri("magnet:?dn=missing-info-hash"), false);
  assert.equal(isValidOfflineMagnetUri("magnet:?xt=urn:btih:bad"), false);
  assert.equal(isValidOfflineMagnetUri("magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&tr=file%3A%2F%2F%2Fetc%2Fpasswd"), false);
  assert.equal(isValidOfflineMagnetUri("magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&tr=https%3A%2F%2Fuser%3Apass%40tracker.example%2Fannounce"), false);
});

test("download authorization applies canonical content and source-specific security checks", async () => {
  const endpoint = await readFile(new URL("../cloudflare/functions/api/download-authorization.js", import.meta.url), "utf8");
  assert.match(endpoint, /parseOfflineContentIdentity\(contentId\)/);
  assert.match(endpoint, /requiresHostAllowlist = \["https", "hls", "dash"\]/);
  assert.match(endpoint, /isValidOfflineMagnetUri\(sourceUrl\)/);
  assert.match(endpoint, /mediaIdentity\.tmdbId/);
});


test("native offline authorization parses standard Firebase Bearer headers", async () => {
  const endpoint = await readFile(new URL("../cloudflare/functions/api/download-authorization.js", import.meta.url), "utf8");
  const slash = String.fromCharCode(92);
  assert.ok(endpoint.includes("authorization.match(/^Bearer" + slash + "s+(.+)$/i);"));
  assert.ok(!endpoint.includes("authorization.match(/^Bearer" + slash + slash + "s+(.+)$/i);"));
});
test("anonymous guest download grants are limited to non-anime movies and device guest scope", async () => {
  const endpoint = await readFile(new URL("../cloudflare/functions/api/download-authorization.js", import.meta.url), "utf8");
  assert.match(endpoint, /claims\.firebase\?\.sign_in_provider === "anonymous"/);
  assert.match(endpoint, /isAnonymousGuest && profileId !== "guest"/);
  assert.match(endpoint, /isAnonymousGuest && mediaIdentity\.mediaType !== "movie"/);
  assert.match(endpoint, /guest-anime-download-unavailable/);
  assert.match(endpoint, /verifyAppCheckToken\(appCheck\)/);
  assert.match(endpoint, /sourceFromRecord\(record, contentId, now/);
});


test("anonymous Firebase identities are allowed only by the native download authorization endpoint", async () => {
  const verifier = await readFile(new URL("../cloudflare/functions/lib/firebase-token-verification.js", import.meta.url), "utf8");
  const endpoint = await readFile(new URL("../cloudflare/functions/api/download-authorization.js", import.meta.url), "utf8");
  assert.match(verifier, /allowAnonymous = false/);
  assert.match(verifier, /sign_in_provider === "anonymous" && allowAnonymous !== true/);
  assert.match(endpoint, /verifyFirebaseIdToken\(match\[1\], projectId, serviceAccount, true\)/);
});
