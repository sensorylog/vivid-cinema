import assert from "node:assert/strict";
import test from "node:test";
import { signDownloadRightsGrant, verifyDownloadRightsGrant } from "./rights-grant.mjs";

const secret = "vivid-download-rights-test-secret-with-more-than-32-bytes";
const input = {
  ownerId: "firebase-user-1",
  contentId: "movie-123",
  mediaKind: "movie",
  infoHash: "a".repeat(40),
  fileIndex: 2,
  sourceId: "vivid-owned-library",
  secret
};

test("validates a short-lived grant bound to owner, title, torrent and file", () => {
  const token = signDownloadRightsGrant(input);
  const claims = verifyDownloadRightsGrant(token, {
    ...input,
    allowedSourceIds: ["vivid-owned-library"]
  });
  assert.equal(claims.sub, input.ownerId);
  assert.equal(claims.contentId, input.contentId);
  assert.equal(claims.infoHash, input.infoHash);
  assert.equal(claims.fileIndex, input.fileIndex);
});

test("rejects a grant for another account, title, hash, media kind or file index", () => {
  const token = signDownloadRightsGrant(input);
  for (const change of [
    { ownerId: "another-user" },
    { contentId: "another-title" },
    { infoHash: "b".repeat(40) },
    { mediaKind: "episode" },
    { fileIndex: 3 }
  ]) {
    assert.equal(verifyDownloadRightsGrant(token, {
      ...input,
      ...change,
      allowedSourceIds: ["vivid-owned-library"]
    }), null);
  }
});

test("rejects expired grants and sources not on the server allowlist", () => {
  const token = signDownloadRightsGrant({ ...input, now: 1_700_000_000_000, ttlSeconds: 60 });
  assert.equal(verifyDownloadRightsGrant(token, {
    ...input,
    allowedSourceIds: ["vivid-owned-library"],
    now: 1_700_000_061_000
  }), null);
  assert.equal(verifyDownloadRightsGrant(token, {
    ...input,
    allowedSourceIds: ["unapproved-source"],
    now: 1_700_000_010_000
  }), null);
});

test("rejects tampered tokens and short signing secrets", () => {
  const token = signDownloadRightsGrant(input);
  assert.equal(verifyDownloadRightsGrant(token + "x", {
    ...input,
    allowedSourceIds: ["vivid-owned-library"]
  }), null);
  assert.throws(() => signDownloadRightsGrant({ ...input, secret: "short" }), /at least 32 bytes/);
});
