import assert from "node:assert/strict";
import test from "node:test";
import { signServiceIdentity, verifyServiceIdentity } from "./service-identity.mjs";

const secret = "vivid-test-secret-with-at-least-thirty-two-characters";

test("accepts a valid short-lived Vivid service identity", () => {
  const now = 1_800_000_000_000;
  const token = signServiceIdentity({ userId: "firebase-user-123", secret, now, nonce: "unique-test-nonce-0001" });
  const claims = verifyServiceIdentity(token, secret, { now });
  assert.equal(claims.userId, "firebase-user-123");
  assert.equal(claims.expiresAt, Math.floor(now / 1000) + 60);
});

test("rejects an expired identity assertion", () => {
  const now = 1_800_000_000_000;
  const token = signServiceIdentity({ userId: "firebase-user-123", secret, now, nonce: "unique-test-nonce-0002" });
  assert.equal(verifyServiceIdentity(token, secret, { now: now + 61_000 }), null);
});

test("rejects tampering and wrong service secrets", () => {
  const now = 1_800_000_000_000;
  const token = signServiceIdentity({ userId: "firebase-user-123", secret, now, nonce: "unique-test-nonce-0003" });
  const [payload, signature] = token.split(".");
  const tampered = payload.slice(0, -2) + "aa." + signature;
  assert.equal(verifyServiceIdentity(tampered, secret, { now }), null);
  assert.equal(verifyServiceIdentity(token, "wrong-secret-with-at-least-thirty-two-characters", { now }), null);
});

test("refuses to sign an identity without a strong shared secret", () => {
  assert.throws(() => signServiceIdentity({ userId: "user", secret: "short" }));
});
