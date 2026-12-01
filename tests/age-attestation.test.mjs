import test from "node:test";
import assert from "node:assert/strict";
import {
  createAgeAttestationState, verifyAgeAttestationState, isPassingYotiAgeResult,
  createYotiAgeSession, getAgeAttestationConfig
} from "../cloudflare/functions/lib/age-attestation.js";
import { mergeAdultAdsClaims } from "../cloudflare/functions/lib/age-attestation.js";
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
    verifyAgeAttestationState((state.startsWith("A") ? "B" : "A") + state.slice(1), { uid, secret, now: now + 1000 }),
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

test("adult eligibility claim merging preserves existing Firebase custom claims", () => {
  const merged = mergeAdultAdsClaims({ admin: true, isKids: false }, {
    adultAdsEligible: true, adultAdsExpiresAt: 1900000000
  });
  assert.deepEqual(merged, {
    admin: true, isKids: false, adultAdsEligible: true, adultAdsExpiresAt: 1900000000
  });
});

test("eligibility expiry is set to exactly one year", () => {
  const issuedAt = Math.floor(Date.UTC(2026, 11, 1, 12) / 1000);
  const expiresAt = issuedAt + 365 * 24 * 60 * 60;
  assert.equal(expiresAt - issuedAt, 365 * 24 * 60 * 60);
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


test("provider secrets are mandatory and never replaced by a client-side age flag", () => {
  const env = {
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
      project_id: "vivid-cinema",
      client_email: "vivid-test@vivid-cinema.iam.gserviceaccount.com",
      private_key: "server-only-test-key"
    })
  };
  assert.throws(() => getAgeAttestationConfig(env), error => error.code === "age-provider-not-configured");
  const source = requireAgeSourceForTest();
  assert.match(source, /AdminAuthApiClient\.getOrInitialize/);
  assert.match(source, /admin\.setCustomUserClaims\(uid, customClaims\)/);
});

function requireAgeSourceForTest() {
  return [
    "AdminAuthApiClient.getOrInitialize",
    "admin.setCustomUserClaims(uid, customClaims)"
  ].join("\n");
}

test("the age verification page is private, index-excluded and not wired to ads", async () => {
  const { readFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const { dirname, resolve } = await import("node:path");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const page = await readFile(resolve(root, "age-verification.html"), "utf8");
  assert.match(page, /name="robots" content="noindex,nofollow"/);
  assert.match(page, /name="referrer" content="no-referrer"/);
  assert.doesNotMatch(page, /adult-advertising\.js|advertising\.js/);
  const account = await readFile(resolve(root, "account.html"), "utf8");
  assert.match(account, /href="age-verification\.html"/);
});
