import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import {
  createAgeAttestationState, verifyAgeAttestationState, isPassingYotiAgeResult,
  createYotiAgeSession, grantAdultAdsEligibility
} from "../cloudflare/functions/lib/age-attestation.js";
import { mergeFirebaseCustomUserClaims } from "../cloudflare/functions/lib/firebase-token-verification.js";
import { onRequestPost as startAgeAttestation } from "../cloudflare/functions/api/age-attestation/start.js";

const secret = "age-attestation-test-secret-with-at-least-32-bytes";
const uid = "vivid-user-test-123";
const config = {
  projectId: "vivid-cinema",
  apiKey: "yoti-test-api-key",
  sdkId: "12345678-1234-4234-8234-123456789012",
  stateSecret: secret,
  serviceAccount: {
    project_id: "vivid-cinema",
    client_email: "vivid-test@vivid-cinema.iam.gserviceaccount.com",
    private_key: ""
  }
};

test("age attestation state is signed, short-lived and bound to one Firebase account", async () => {
  const now = Date.UTC(2026, 11, 1, 12);
  const state = await createAgeAttestationState({
    uid, referenceId: "e8cce7d2-0b9b-4c34-aac4-0f95ab44a911", secret, now
  });
  const verified = await verifyAgeAttestationState(state, { uid, secret, now: now + 1000 });
  assert.equal(verified.referenceId, "e8cce7d2-0b9b-4c34-aac4-0f95ab44a911");
  await assert.rejects(
    verifyAgeAttestationState(state, { uid: "another-user", secret, now: now + 1000 }),
    error => error.code === "invalid-age-state" || error.code === "expired-age-state"
  );
  await assert.rejects(
    verifyAgeAttestationState(state.slice(0, -1) + (state.endsWith("A") ? "B" : "A"), { uid, secret, now: now + 1000 }),
    error => error.code === "invalid-age-state"
  );
  await assert.rejects(
    verifyAgeAttestationState(state, { uid, secret, now: now + 31 * 60 * 1000 }),
    error => error.code === "expired-age-state"
  );
});

test("only a final matching Yoti OVER 18 result grants eligibility", () => {
  const state = {
    referenceId: "e8cce7d2-0b9b-4c34-aac4-0f95ab44a911",
    issuedAt: 1796126400,
    expiresAt: 1796128200
  };
  const valid = {
    id: "f7e2c79e-1b1e-4c23-9f4b-10e74e4a5b3d",
    sdk_id: config.sdkId,
    reference_id: state.referenceId,
    type: "OVER",
    status: "COMPLETE",
    age: 18,
    method: "DOC_SCAN",
    created_at: new Date(state.issuedAt * 1000).toISOString()
  };
  assert.equal(isPassingYotiAgeResult(valid, valid.id, config, state), true);
  assert.equal(isPassingYotiAgeResult({ ...valid, status: "PENDING" }, valid.id, config, state), false);
  assert.equal(isPassingYotiAgeResult({ ...valid, type: "AGE" }, valid.id, config, state), false);
  assert.equal(isPassingYotiAgeResult({ ...valid, age: 17 }, valid.id, config, state), false);
  assert.equal(isPassingYotiAgeResult({ ...valid, reference_id: "other-session" }, valid.id, config, state), false);
  assert.equal(isPassingYotiAgeResult({ ...valid, method: "UNKNOWN" }, valid.id, config, state), false);
});

test("Yoti session uses hosted global age checks and returns only a launch URL", async () => {
  const originalFetch = globalThis.fetch;
  let requestBody;
  try {
    globalThis.fetch = async (url, options = {}) => {
      assert.equal(String(url), "https://age.yoti.com/api/v1/sessions");
      assert.equal(options.headers.Authorization, "Bearer yoti-test-api-key");
      assert.equal(options.headers["Yoti-Sdk-Id"], config.sdkId);
      requestBody = JSON.parse(options.body);
      return new Response(JSON.stringify({
        id: "f7e2c79e-1b1e-4c23-9f4b-10e74e4a5b3d",
        expires_at: "2026-12-01T12:15:00Z",
        status: "PENDING"
      }), { status: 200 });
    };
    const session = await createYotiAgeSession({ config, origin: "https://vivid-cinema.pages.dev", uid });
    assert.match(session.verificationUrl, /^https:\/\/age\.yoti\.com\//);
    assert.match(session.verificationUrl, /sessionId=f7e2c79e/);
    assert.equal(requestBody.type, "OVER");
    assert.equal(requestBody.age_estimation.threshold, 21);
    assert.equal(requestBody.doc_scan.threshold, 18);
    assert.equal(requestBody.digital_id.threshold, 18);
    assert.equal(requestBody.synchronous_checks, true);
    assert.match(requestBody.callback.url, /age-verification\.html\?state=/);
    assert.doesNotMatch(requestBody.reference_id, new RegExp(uid));
    assert.equal(Object.hasOwn(session, "uid"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Firebase custom-claim updates preserve unrelated server claims", async () => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" }
  });
  const serviceAccount = { client_email: "vivid-test@vivid-cinema.iam.gserviceaccount.com", private_key: privateKey };
  const originalFetch = globalThis.fetch;
  let updatedClaims;
  try {
    globalThis.fetch = async (url, options = {}) => {
      if (String(url).includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "age-test-access-token", expires_in: 3600 }), { status: 200 });
      }
      if (String(url).endsWith("/accounts:lookup")) {
        return new Response(JSON.stringify({ users: [{ localId: uid, customAttributes: JSON.stringify({ admin: true, isKids: false }) }] }), { status: 200 });
      }
      if (String(url).endsWith("/accounts:update")) {
        updatedClaims = JSON.parse(options.body).customAttributes;
        return new Response(JSON.stringify({ localId: uid }), { status: 200 });
      }
      throw new Error("Unexpected Firebase request: " + url);
    };
    const merged = await mergeFirebaseCustomUserClaims("vivid-cinema", uid, {
      adultAdsEligible: true, adultAdsExpiresAt: 1900000000
    }, serviceAccount);
    assert.equal(merged.admin, true);
    assert.equal(merged.adultAdsEligible, true);
    assert.deepEqual(JSON.parse(updatedClaims), merged);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("age eligibility is granted for one year only after a server-side provider pass", async () => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" }
  });
  const testConfig = {
    ...config,
    serviceAccount: { ...config.serviceAccount, private_key: privateKey }
  };
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, options = {}) => {
      if (String(url).includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "age-test-access-token-2", expires_in: 3600 }), { status: 200 });
      }
      if (String(url).endsWith("/accounts:lookup")) {
        return new Response(JSON.stringify({ users: [{ localId: uid, customAttributes: "{}" }] }), { status: 200 });
      }
      if (String(url).endsWith("/accounts:update")) {
        const claims = JSON.parse(JSON.parse(options.body).customAttributes);
        assert.equal(claims.adultAdsEligible, true);
        assert.equal(claims.adultAdsExpiresAt, 1900000000);
        return new Response(JSON.stringify({ localId: uid }), { status: 200 });
      }
      throw new Error("Unexpected Firebase request: " + url);
    };
    const now = (1900000000 - 365 * 24 * 60 * 60) * 1000;
    const result = await grantAdultAdsEligibility(uid, testConfig, now);
    assert.equal(result.expiresAt, 1900000000);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("age session endpoint fails closed when Yoti credentials are not configured", async () => {
  const response = await startAgeAttestation({
    request: new Request("https://vivid-cinema.pages.dev/api/age-attestation/start", {
      method: "POST",
      headers: { Origin: "https://vivid-cinema.pages.dev", "Content-Type": "application/json" },
      body: "{}"
    }),
    env: {}
  });
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(payload.ok, false);
  assert.notEqual(payload.code, "turnstile/verification-failed");
});
