import { verifyFirebaseIdToken } from "./firebase-token-verification.js";


const PROJECT_ID = "vivid-cinema";
const SESSION_TTL_SECONDS = 900;
const STATE_TTL_SECONDS = 1800;
const encoder = new TextEncoder();

const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  "https://vivid-cinema.pages.dev",
  "https://vivid-cinema.web.app",
  "https://vivid-cinema.firebaseapp.com"
]);

export class AgeAttestationError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "AgeAttestationError";
    this.status = status;
    this.code = code;
  }
}

function allowedAgeOrigin(origin, env = {}) {
  if (!origin) return false;
  const extra = String(env.VIVID_ALLOWED_ORIGINS || "").split(",").map(value => value.trim()).filter(Boolean);
  if (DEFAULT_ALLOWED_ORIGINS.includes(origin) || extra.includes(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.hostname === "localhost" && ["http:", "https:", "capacitor:"].includes(parsed.protocol)) return true;
    return parsed.protocol === "https:" &&
      (parsed.hostname === "vivid-cinema.pages.dev" || parsed.hostname.endsWith(".vivid-cinema.pages.dev"));
  } catch {
    return false;
  }
}

export function ageJson(data, status, origin, env = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, max-age=0",
    "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff"
  });
  if (origin && allowedAgeOrigin(origin, env)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
  }
  return new Response(JSON.stringify(data), { status, headers });
}

export function ageOptionsResponse(origin, env = {}) {
  if (!allowedAgeOrigin(origin, env)) return ageJson({ ok: false, code: "origin-not-allowed" }, 403, "", env);
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Max-Age": "600",
      "Vary": "Origin",
      "Cache-Control": "no-store"
    }
  });
}

export function validateAgeOrigin(request, env) {
  let origin = request.headers.get("Origin") || "";
  if (!origin) {
    try { origin = new URL(request.url).origin; } catch {}
  }
  if (!allowedAgeOrigin(origin, env)) {
    throw new AgeAttestationError(403, "origin-not-allowed", "This Vivid origin is not allowed.");
  }
  return origin;
}

export function getAgeAttestationConfig(env) {
  let serviceAccount;
  try {
    serviceAccount = JSON.parse(String(env.AGE_ATTESTATION_FIREBASE_SERVICE_ACCOUNT_JSON || ""));
  } catch {
    throw new AgeAttestationError(503, "firebase-not-configured", "Vivid's secure account service is not configured.");
  }
  const projectId = String(env.FIREBASE_PROJECT_ID || serviceAccount.project_id || "");
  if (projectId !== PROJECT_ID || serviceAccount.project_id !== PROJECT_ID ||
      !serviceAccount.client_email || !serviceAccount.private_key) {
    throw new AgeAttestationError(503, "firebase-not-configured", "Vivid's secure account service is not configured correctly.");
  }
  if (String(env.AGE_ATTESTATION_LEGAL_APPROVAL || "").toLowerCase() !== "true") {
    throw new AgeAttestationError(503, "age-legal-review-pending", "Age verification is not enabled yet. Please try again later.");
  }
  const apiKey = String(env.YOTI_AGE_API_KEY || "");
  const sdkId = String(env.YOTI_AGE_SDK_ID || "");
  const stateSecret = String(env.AGE_ATTESTATION_STATE_SECRET || "");
  if (!apiKey || !/^[A-Za-z0-9_-]{14,40}$/.test(sdkId) || encoder.encode(stateSecret).length < 32) {
    throw new AgeAttestationError(503, "age-provider-not-configured", "Age verification is not available yet. Please try again later.");
  }
  return { projectId, serviceAccount, apiKey, sdkId, stateSecret };
}

export async function requireAgeAttestationUser(request, config) {
  const authorization = request.headers.get("Authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new AgeAttestationError(401, "unauthenticated", "Sign in to verify your age.");
  let claims;
  try {
    claims = await verifyFirebaseIdToken(match[1], config.projectId, config.serviceAccount);
  } catch (error) {
    const code = error?.code || "invalid-id-token";
    const status = code === "auth/internal-error" ? 503 : 401;
    throw new AgeAttestationError(status, code, status === 503
      ? "Vivid could not securely check your account right now. Please retry."
      : "Your Vivid sign-in session is invalid. Please sign in again.");
  }
  if (claims.email_verified !== true) {
    throw new AgeAttestationError(403, "email-not-verified", "Verify your Vivid account email before completing age verification.");
  }
  if (claims.isKids === true || (claims.profileId && claims.profileId !== "owner")) {
    throw new AgeAttestationError(403, "owner-profile-required", "Age verification must be completed from the account owner's profile.");
  }
  return claims;
}

function base64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function fromBase64Url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function uidBinding(uid, secret) {
  const key = await hmacKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode("vivid-age-user:" + uid));
  return base64Url(signature);
}

export async function createAgeAttestationState({ uid, referenceId, secret, now = Date.now() }) {
  const issuedAt = Math.floor(now / 1000);
  const payload = {
    uidBinding: await uidBinding(uid, secret),
    referenceId,
    issuedAt,
    expiresAt: issuedAt + STATE_TTL_SECONDS
  };
  const encoded = base64Url(encoder.encode(JSON.stringify(payload)));
  const key = await hmacKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(encoded));
  return encoded + "." + base64Url(signature);
}

export async function verifyAgeAttestationState(state, { uid, secret, now = Date.now() }) {
  if (typeof state !== "string" || state.length > 4096) {
    throw new AgeAttestationError(400, "invalid-age-state", "The age-verification session could not be confirmed. Please restart.");
  }
  const [encoded, signature, extra] = state.split(".");
  if (!encoded || !signature || extra !== undefined) {
    throw new AgeAttestationError(400, "invalid-age-state", "The age-verification session could not be confirmed. Please restart.");
  }
  let valid = false;
  try {
    const key = await hmacKey(secret);
    valid = await crypto.subtle.verify("HMAC", key, fromBase64Url(signature), encoder.encode(encoded));
  } catch {}
  if (!valid) throw new AgeAttestationError(403, "invalid-age-state", "The age-verification session could not be confirmed. Please restart.");
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(fromBase64Url(encoded))); }
  catch { throw new AgeAttestationError(400, "invalid-age-state", "The age-verification session could not be confirmed. Please restart."); }
  const current = Math.floor(now / 1000);
  const binding = await uidBinding(uid, secret);
  if (payload.uidBinding !== binding || !/^[0-9a-f-]{36}$/i.test(payload.referenceId || "") ||
      !Number.isInteger(payload.issuedAt) || !Number.isInteger(payload.expiresAt) ||
      payload.issuedAt > current + 60 || payload.expiresAt <= current ||
      payload.expiresAt - payload.issuedAt !== STATE_TTL_SECONDS) {
    throw new AgeAttestationError(403, "expired-age-state", "This age-verification session has expired. Please start again.");
  }
  return payload;
}

export async function createYotiAgeSession({ config, origin, uid }) {
  const referenceId = crypto.randomUUID();
  const state = await createAgeAttestationState({
    uid, referenceId, secret: config.stateSecret
  });
  const callbackUrl = new URL("/age-verification.html", origin);
  callbackUrl.searchParams.set("state", state);
  const cancelUrl = new URL("/age-verification.html?cancelled=1", origin);
  const requestBody = {
    type: "OVER",
    ttl: SESSION_TTL_SECONDS,
    age_estimation: { allowed: true, threshold: 21, level: "PASSIVE" },
    digital_id: { allowed: true, threshold: 18, age_estimation_allowed: true, age_estimation_threshold: 21 },
    doc_scan: { allowed: true, threshold: 18, authenticity: "AUTO", level: "PASSIVE" },
    credit_card: { allowed: false },
    mobile: { allowed: false },
    reference_id: referenceId,
    callback: { auto: true, url: callbackUrl.toString() },
    cancel_url: cancelUrl.toString(),
    synchronous_checks: true,
    retry_enabled: false,
    resume_enabled: false
  };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch("https://age.yoti.com/api/v1/sessions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + config.apiKey,
        "Yoti-Sdk-Id": config.sdkId,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !/^[0-9a-f-]{36}$/i.test(result.id || "")) {
      throw new AgeAttestationError(response.status === 429 ? 429 : 502, "age-provider-session-failed", "The age-verification provider could not start a session. Please retry.");
    }
    return {
      sessionId: result.id,
      state,
      expiresAt: result.expires_at || new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
      verificationUrl: "https://age.yoti.com/?sessionId=" + encodeURIComponent(result.id) + "&sdkId=" + encodeURIComponent(config.sdkId)
    };
  } catch (error) {
    if (error instanceof AgeAttestationError) throw error;
    throw new AgeAttestationError(503, "age-provider-unavailable", "The age-verification provider is temporarily unavailable. Please retry.");
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchYotiAgeResult(sessionId, config) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch("https://age.yoti.com/api/v1/sessions/" + encodeURIComponent(sessionId) + "/result", {
      method: "GET",
      headers: {
        Authorization: "Bearer " + config.apiKey,
        "Yoti-Sdk-Id": config.sdkId,
        Accept: "application/json"
      },
      signal: controller.signal
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new AgeAttestationError(response.status === 404 ? 404 : 502, "age-provider-result-failed", "The age-verification result could not be retrieved. Please retry.");
    }
    return result;
  } catch (error) {
    if (error instanceof AgeAttestationError) throw error;
    throw new AgeAttestationError(503, "age-provider-unavailable", "The age-verification provider is temporarily unavailable. Please retry.");
  } finally {
    clearTimeout(timeout);
  }
}

export function isPassingYotiAgeResult(result, sessionId, config, state) {
  const methodThresholds = { DOC_SCAN: 18, DIGITAL_ID: 18, AGE_ESTIMATION: 21 };
  const method = String(result?.method || "").toUpperCase();
  const createdAt = Date.parse(result?.created_at || "");
  return result?.id === sessionId &&
    result?.sdk_id === config.sdkId &&
    result?.reference_id === state.referenceId &&
    result?.type === "OVER" &&
    result?.status === "COMPLETE" &&
    Number(result?.age) === methodThresholds[method] &&
    Object.hasOwn(methodThresholds, method) &&
    Number.isFinite(createdAt) &&
    createdAt >= (state.issuedAt - 60) * 1000 &&
    createdAt <= (state.expiresAt + 60) * 1000;
}

export function mergeAdultAdsClaims(existingClaims, updates) {
  const existing = existingClaims && typeof existingClaims === "object" && !Array.isArray(existingClaims)
    ? existingClaims : {};
  return { ...existing, ...updates };
}

export async function grantAdultAdsEligibility(uid, config, now = Date.now()) {
  const issuedAt = Math.floor(now / 1000);
  const expiresAt = issuedAt + 365 * 24 * 60 * 60;
  try {
    const { AdminAuthApiClient, ServiceAccountCredential } = await import("firebase-auth-cloudflare-workers");
    const credential = new ServiceAccountCredential(JSON.stringify(config.serviceAccount));
    const admin = AdminAuthApiClient.getOrInitialize(config.projectId, credential);
    const account = await admin.getAccountInfoByUid(uid);
    if (!account || account.disabled === true) {
      throw new AgeAttestationError(404, "firebase-account-not-found", "The Vivid account could not be confirmed.");
    }
    const customClaims = mergeAdultAdsClaims(account.customClaims, {
      adultAdsEligible: true,
      adultAdsProvider: "yoti",
      adultAdsExpiresAt: expiresAt
    });
    await admin.setCustomUserClaims(uid, customClaims);
    return { issuedAt, expiresAt };
  } catch (error) {
    if (error instanceof AgeAttestationError) throw error;
    throw new AgeAttestationError(503, "firebase-claims-update-failed", "The age check passed, but Vivid could not securely update your account. Please retry.");
  }
}
