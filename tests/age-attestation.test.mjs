import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
  assert.equal(isPassingYotiAgeResult({ ...valid, method: "AGE_ESTIMATION", age: 21 }, valid.id, config, state), true);
  assert.equal(isPassingYotiAgeResult({ ...valid, method: "AGE_ESTIMATION", age: 18 }, valid.id, config, state), false);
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

test("eligibility expiry is set to exactly one year", async () => {
  const source = await readFile(new URL("../cloudflare/functions/lib/age-attestation.js", import.meta.url), "utf8");
  assert.match(source, /const expiresAt = issuedAt \+ 365 \* 24 \* 60 \* 60/);
  assert.match(source, /adultAdsExpiresAt: expiresAt/);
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


test("provider secrets are mandatory and eligibility is written only by Firebase Admin Auth", async () => {
  const env = {
    AGE_ATTESTATION_FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
      project_id: "vivid-cinema",
      client_email: "vivid-test@vivid-cinema.iam.gserviceaccount.com",
      private_key: "server-only-test-key"
    })
  };
  assert.throws(() => getAgeAttestationConfig(env), error => error.code === "age-legal-review-pending");
  assert.throws(() => getAgeAttestationConfig({ ...env, AGE_ATTESTATION_LEGAL_APPROVAL: "true" }), error => error.code === "age-provider-not-configured");
  const source = await readFile(new URL("../cloudflare/functions/lib/age-attestation.js", import.meta.url), "utf8");
  assert.match(source, /AdminAuthApiClient\.getOrInitialize/);
  assert.match(source, /admin\.setCustomUserClaims\(uid, customClaims\)/);
  assert.match(source, /adultAdsProvider: "yoti"/);
  assert.match(source, /claims\.email_verified !== true/);
  assert.match(source, /claims\.isKids === true \|\| \(claims\.profileId && claims\.profileId !== "owner"\)/);
  const tokenHelper = await readFile(new URL("../cloudflare/functions/lib/firebase-token-verification.js", import.meta.url), "utf8");
  assert.match(tokenHelper, /const oauthCache = new Map\(\)/);
  assert.match(tokenHelper, /oauthCache\.get\(cacheKey\)/);
});

test("the age verification page is private, index-excluded and not wired to ads", async () => {
  const page = await readFile(new URL("../age-verification.html", import.meta.url), "utf8");
  assert.match(page, /name="robots" content="noindex,nofollow"/);
  assert.match(page, /name="referrer" content="no-referrer"/);
  assert.doesNotMatch(page, /adult-advertising\.js|advertising\.js/);
  const account = await readFile(new URL("../account.html", import.meta.url), "utf8");
  assert.match(account, /href="age-verification\.html"/);
  const headers = await readFile(new URL("../_headers", import.meta.url), "utf8");
  assert.match(headers, /\/age-verification\.html[\s\S]*?Cache-Control: no-store[\s\S]*?Referrer-Policy: no-referrer[\s\S]*?X-Robots-Tag: noindex, nofollow/);
});


test("age verification callback is network-only and its assets are cached separately", async () => {
  const worker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");
  const client = await readFile(new URL("../scripts/age-verification.js", import.meta.url), "utf8");
  assert.match(worker, /vivid-cinema-shell-v410/);
  assert.doesNotMatch(worker, /"\.\/age-verification\.html"/);
  assert.match(worker, /age-verification\.html\$\/.test\(url\.pathname\)/);
  assert.match(worker, /\.\/styles\/vivid-age-verification\.css/);
  assert.match(worker, /\.\/scripts\/age-verification\.js/);
  assert.match(client, /AGE_API_ORIGIN = "https:\/\/vivid-cinema\.pages\.dev"/);
  assert.match(client, /credentials: "omit"/);
});

test("age verification API callback always uses an HTTPS Vivid site origin", async () => {
  const startRoute = await readFile(new URL("../cloudflare/functions/api/age-attestation/start.js", import.meta.url), "utf8");
  assert.match(startRoute, /origin\.startsWith\("https:\/\/".*https:\/\/vivid-cinema\.pages\.dev/);
});


test("public age availability endpoint reveals only enabled or disabled state", async () => {
  const { onRequestGet } = await import("../cloudflare/functions/api/age-attestation/status.js");
  const request = new Request("https://vivid-cinema.pages.dev/api/age-attestation/status", {
    headers: { Origin: "https://vivid-cinema.pages.dev" }
  });
  const disabled = await onRequestGet({ request, env: {} });
  assert.equal(disabled.status, 200);
  assert.deepEqual(await disabled.json(), { ok: true, available: false });

  const enabled = await onRequestGet({
    request,
    env: {
      AGE_ATTESTATION_FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        project_id: "vivid-cinema",
        client_email: "age-check@vivid-cinema.iam.gserviceaccount.com",
        private_key: "server-only-test-key"
      }),
      YOTI_AGE_API_KEY: "yoti-test-key",
      YOTI_AGE_SDK_ID: "12345678-1234-4234-8234-123456789012",
      AGE_ATTESTATION_STATE_SECRET: secret,
      AGE_ATTESTATION_LEGAL_APPROVAL: "true"
    }
  });
  assert.equal(enabled.status, 200);
  assert.deepEqual(await enabled.json(), { ok: true, available: true });
});
