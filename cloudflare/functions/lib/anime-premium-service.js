import { verifyFirebaseIdToken } from "./firebase-token-verification.js";
import { initializeApp as initializeRestApp } from "@ljoukov/firebase-admin-cloudflare/app";
import { getFirestore, Timestamp } from "@ljoukov/firebase-admin-cloudflare/firestore";

const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  "https://vivid-cinema.pages.dev",
  "https://vivid-cinema.web.app",
  "https://vivid-cinema.firebaseapp.com"
]);
let cachedProjectId = "";
let cachedDb = null;
let cachedServiceAccount = null;
let cachedServiceAccountRaw = "";

export class AnimePremiumError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "AnimePremiumError";
    this.status = status;
    this.code = code;
  }
}

export function allowedOrigin(origin, env = {}) {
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

export function jsonResponse(data, status = 200, origin = "", env = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, max-age=0",
    "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff"
  });
  if (origin && allowedOrigin(origin, env)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
  }
  return new Response(JSON.stringify(data), { status, headers });
}

export function optionsResponse(origin, env = {}) {
  if (!allowedOrigin(origin, env)) return jsonResponse({ ok: false, code: "origin-not-allowed" }, 403, "", env);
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

// Firebase Admin is retained only for authenticated playback sessions,
// private anime-library data and abuse-prevention rate limits.
export function getPremiumServices(env) {
  const raw = String(env.FIREBASE_SERVICE_ACCOUNT_JSON || "");
  if (!raw) throw new AnimePremiumError(503, "firebase-not-configured", "Vivid account services are not configured.");
  const configuredProjectId = String(env.FIREBASE_PROJECT_ID || "").trim();
  if (cachedDb && cachedServiceAccountRaw === raw && cachedProjectId === (configuredProjectId || cachedServiceAccount?.project_id || "")) {
    return { db: cachedDb, serviceAccount: cachedServiceAccount, projectId: cachedProjectId };
  }
  let serviceAccount;
  try { serviceAccount = JSON.parse(raw); }
  catch { throw new AnimePremiumError(503, "firebase-not-configured", "Vivid account services are not configured."); }
  const serviceAccountProjectId = String(serviceAccount.project_id || "").trim();
  const projectId = configuredProjectId || serviceAccountProjectId;
  if (!projectId || !serviceAccount.client_email || !serviceAccount.private_key) {
    throw new AnimePremiumError(503, "firebase-not-configured", "Vivid account services are not configured.");
  }
  if (serviceAccountProjectId && configuredProjectId && serviceAccountProjectId !== configuredProjectId) {
    throw new AnimePremiumError(503, "firebase-project-mismatch", "The Firebase project configuration does not match the service account.");
  }
  const normalizedServiceAccountJson = JSON.stringify({ ...serviceAccount, project_id: projectId });
  const app = initializeRestApp({ serviceAccountJson: normalizedServiceAccountJson, projectId }, "vivid-anime-" + projectId);
  cachedDb = getFirestore(app);
  cachedProjectId = projectId;
  cachedServiceAccount = serviceAccount;
  cachedServiceAccountRaw = raw;
  return { db: cachedDb, serviceAccount, projectId };
}

export async function requirePremiumUser(request, env) {
  const authorization = request.headers.get("Authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new AnimePremiumError(401, "unauthenticated", "Sign in with your Vivid account to continue.");
  const { serviceAccount, projectId } = getPremiumServices(env);
  let claims;
  try { claims = await verifyFirebaseIdToken(match[1], projectId, serviceAccount); }
  catch (error) {
    throw new AnimePremiumError(401, error?.code || "invalid-id-token", "Your Vivid sign-in needs refreshing. Please sign in again.");
  }
  if (!claims.email || claims.email_verified !== true) {
    throw new AnimePremiumError(403, "email-not-verified", "Verify your Vivid email address before continuing.");
  }
  return claims;
}

export function timestampFromMillis(value) {
  return Timestamp.fromMillis(value);
}

export async function enforceRateLimit(db, uid, action, limit, windowMs) {
  const now = Date.now();
  const bucket = Math.floor(now / windowMs);
  const reference = String(uid) + "_" + String(action).replace(/[^A-Za-z0-9_-]/g, "") + "_" + bucket;
  const ref = db.collection("animePremiumRateLimits").doc(reference);
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    const count = snapshot.exists ? Number(snapshot.data()?.count || 0) : 0;
    if (count >= limit) throw new AnimePremiumError(429, "rate-limited", "Too many requests. Please wait a moment and try again.");
    transaction.set(ref, {
      uid, action, count: count + 1,
      windowStart: Timestamp.fromMillis(bucket * windowMs),
      expiresAt: Timestamp.fromMillis((bucket + 2) * windowMs)
    }, { merge: true });
  });
}
