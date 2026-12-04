import test from "node:test";
import assert from "node:assert/strict";
import { parseOfflineContentIdentity } from "../cloudflare/functions/lib/offline-content-identity.js";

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
