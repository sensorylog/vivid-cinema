import {
  allowedOrigin, AnimePremiumError, enforceRateLimit, getPremiumServices, jsonResponse, hasPremiumMembership
} from "../lib/anime-premium-service.js";
import { verifyAppCheckToken, verifyFirebaseIdToken } from "../lib/firebase-token-verification.js";
import { requireUnlockedProfile } from "../lib/profile-service.js";
import { VIVID_CONFIG } from "../../../scripts/config.js";
import { isAnimeMetadata } from "../../../scripts/anime-eligibility.js";
import { isValidOfflineMagnetUri, parseOfflineContentIdentity } from "../lib/offline-content-identity.js";

const GRANT_TTL_MS = 10 * 60 * 1000;
const MAX_BODY_BYTES = 8192;

function b64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\\+/g, "-").replace(/\\//g, "_");
}
function fromB64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
function json(value) { return new TextEncoder().encode(JSON.stringify(value)); }
async function signingKey(env) {
  let secret = String(env.VIVID_DOWNLOAD_GRANT_SECRET || "");
  if (secret.length < 32) {
    try { secret = String(JSON.parse(String(env.FIREBASE_SERVICE_ACCOUNT_JSON || "")).private_key || ""); }
    catch { secret = ""; }
  }
  if (secret.length < 32) throw new AnimePremiumError(503, "download-grants-not-configured", "Offline downloads are not configured yet.");
  return crypto.subtle.importKey("raw", new TextEncoder().encode("vivid-offline-grants-v1|" + secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function signGrant(payload, env) {
  const key = await signingKey(env);
  const encoded = b64url(json(payload));
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(encoded));
  return encoded + "." + b64url(new Uint8Array(signature));
}
async function verifyGrant(token, env) {
  if (typeof token !== "string" || token.length > 8192) throw new AnimePremiumError(401, "invalid-download-grant", "The offline permission has expired. Request it again.");
  const [encoded, signature, extra] = token.split(".");
  if (!encoded || !signature || extra) throw new AnimePremiumError(401, "invalid-download-grant", "The offline permission is invalid.");
  const valid = await crypto.subtle.verify("HMAC", await signingKey(env), fromB64url(signature), new TextEncoder().encode(encoded));
  if (!valid) throw new AnimePremiumError(401, "invalid-download-grant", "The offline permission is invalid.");
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(fromB64url(encoded))); }
  catch { throw new AnimePremiumError(401, "invalid-download-grant", "The offline permission is invalid."); }
  if (!payload.uid || !payload.contentId || !Number.isFinite(payload.exp) || payload.exp <= Date.now()) {
    throw new AnimePremiumError(401, "expired-download-grant", "The offline permission has expired. Request it again.");
  }
  return payload;
}
function expiryMillis(value) {
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}
function normalizedHosts(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(item => String(item || "").trim().toLowerCase()).filter(host =>
    host.length <= 253 && /^[a-z0-9.-]+$/.test(host) && !host.startsWith(".") && !host.endsWith(".")
  ))].slice(0, 20);
}
function normalizedRequestHeaders(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const blocked = new Set(["host", "content-length", "connection", "transfer-encoding", "accept-encoding"]);
  const result = {};
  for (const [rawName, rawValue] of Object.entries(value).slice(0, 20)) {
    const name = String(rawName || "").trim();
    const headerValue = String(rawValue ?? "").trim();
    if (!/^[!#$%&'*+.^_`|~0-9a-z-]{1,80}$/i.test(name) ||
        blocked.has(name.toLowerCase()) || !headerValue || headerValue.length > 2048 ||
        /[\r\n]/.test(headerValue)) continue;
    result[name] = headerValue;
  }
  return result;
}
function sourceFromRecord(record, contentId, now, releaseId = "") {
  if (!record || record.enabled !== true || record.status !== "active") {
    throw new AnimePremiumError(403, "offline-not-authorized", "This title is not currently authorized for offline viewing.");
  }
  const releases = Array.isArray(record.releases) ? record.releases : [record];
  const release = releases.find((item, index) =>
    String(item?.id || (index === 0 ? "default" : "")).trim() === releaseId
  );
  if (!release) throw new AnimePremiumError(404, "offline-release-not-found", "That download option is no longer available.");
  if (Array.isArray(record.releases) && (release.enabled !== true || release.status !== "active")) {
    throw new AnimePremiumError(403, "offline-release-disabled", "That download option is not currently available.");
  }
  const providerId = String(release.providerId || record.providerId || "").trim();
  const sourceType = String(release.sourceType || record.sourceType || "").trim().toLowerCase();
  const sourceUrl = String(release.sourceUrl || record.sourceUrl || "").trim();
  if (release.isLive === true || record.isLive === true || release.drmProtected === true || record.drmProtected === true ||
      release.requiresOfflineLicense === true || record.requiresOfflineLicense === true) {
    throw new AnimePremiumError(403, "offline-format-not-supported", "This live or DRM-protected stream does not support Vivid offline downloads.");
  }
  const allowedHosts = normalizedHosts(release.allowedHosts || record.allowedHosts);
  const sha256 = String(release.sha256 || record.sha256 || "").trim().toLowerCase();
  if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new AnimePremiumError(403, "offline-checksum-invalid", "The provider's file checksum is invalid.");
  }
  const rightsExpiry = expiryMillis(release.rightsExpiresAt || record.rightsExpiresAt);
  const sourceExpiryValue = release.sourceExpiresAt ?? record.sourceExpiresAt;
  const sourceExpiry = sourceExpiryValue == null ? rightsExpiry : expiryMillis(sourceExpiryValue);
  if (!Number.isFinite(sourceExpiry) || sourceExpiry <= now) throw new AnimePremiumError(403, "offline-source-expired", "The provider's download source has expired.");
  const requiresHostAllowlist = ["https", "hls", "dash"].includes(sourceType);
  if (!providerId || !["https", "magnet", "hls", "dash"].includes(sourceType) ||
      !sourceUrl || (requiresHostAllowlist && allowedHosts.length === 0) ||
      !Number.isFinite(rightsExpiry) || rightsExpiry <= now) {
    throw new AnimePremiumError(403, "offline-rights-invalid", "The provider's offline permission is incomplete or expired.");
  }
  if (sourceType === "https" || sourceType === "hls" || sourceType === "dash") {
    let parsed;
    try { parsed = new URL(sourceUrl); } catch { throw new AnimePremiumError(403, "offline-source-invalid", "The provider's offline source is invalid."); }
    if (parsed.protocol !== "https:" || !allowedHosts.includes(parsed.hostname.toLowerCase())) {
      throw new AnimePremiumError(403, "offline-source-invalid", "The provider's offline source is outside its approved hosts.");
    }
    if ((sourceType === "hls" || sourceType === "dash") && (parsed.search || parsed.hash)) {
      throw new AnimePremiumError(403, "offline-source-invalid", "Adaptive offline manifests must use stable URLs without embedded access tokens.");
    }
  } else if (!isValidOfflineMagnetUri(sourceUrl)) {
    throw new AnimePremiumError(403, "offline-source-invalid", "The provider's torrent source must contain a valid BitTorrent info hash and safe tracker URLs.");
  }
  return {
    contentId,
    releaseId: String(release.id || releaseId || "default").slice(0, 100),
    providerId,
    sourceType,
    sourceUrl,
    allowedHosts,
    headers: normalizedRequestHeaders(release.headers || release.requestHeaders || record.headers || record.requestHeaders),
    title: String(release.title || record.title || contentId).slice(0, 180),
    quality: String(release.quality || release.resolution || "Available").slice(0, 40),
    sizeBytes: Number.isFinite(Number(release.sizeBytes || 0)) ? Math.max(0, Math.min(Number(release.sizeBytes || 0), 10_000_000_000_000)) : 0,
    fileName: String(release.fileName || record.fileName || "").slice(0, 180),
    mimeType: String(release.mimeType || record.mimeType || "").slice(0, 100),
    sha256: sha256 || null,
    rightsExpiresAt: rightsExpiry,
    sourceExpiresAt: sourceExpiry,
    sourceVersion: String(release.sourceVersion || record.sourceVersion || "1").slice(0, 80)
  };
}
function listReleaseOptions(record, contentId, now) {
  if (!record || record.enabled !== true || record.status !== "active") {
    throw new AnimePremiumError(403, "offline-not-authorized", "This title is not currently authorized for offline viewing.");
  }
  const releases = Array.isArray(record.releases) ? record.releases : [{ ...record, id: "default" }];
  return releases.map((release, index) => {
    const id = String(release?.id || (index === 0 ? "default" : "")).trim();
    if (!id || (Array.isArray(record.releases) && (release?.enabled !== true || release?.status !== "active"))) return null;
    try {
      const source = sourceFromRecord({ ...record, ...release, enabled: record.enabled, status: "active" }, contentId, now, id);
      return { id, quality: source.quality, sizeBytes: source.sizeBytes, sourceType: source.sourceType };
    } catch { return null; }
  }).filter(Boolean).slice(0, 20);
}
function response(payload, status, origin, env) { return jsonResponse(payload, status, origin || "", env); }

export async function onRequestOptions({ request, env }) {
  const origin = request.headers.get("Origin") || "";
  if (origin && !allowedOrigin(origin, env)) return response({ ok: false }, 403, "", env);
  return new Response(null, { status: 204, headers: {
    "Access-Control-Allow-Origin": origin || "https://vivid-cinema.pages.dev",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Vivid-Client, X-Firebase-AppCheck",
    "Access-Control-Max-Age": "600", "Vary": "Origin", "Cache-Control": "no-store"
  }});
}

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get("Origin") || "";
  const native = request.headers.get("X-Vivid-Client") === "android-native";
  if (origin && !allowedOrigin(origin, env)) return response({ ok: false, code: "origin-not-allowed" }, 403, "", env);
  if (!origin && !native) return response({ ok: false, code: "origin-not-allowed" }, 403, "", env);
  try {
    if (!native) throw new AnimePremiumError(403, "native-client-required", "Offline grants are available only to the verified Vivid app.");
    const authorization = request.headers.get("Authorization") || "";
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) throw new AnimePremiumError(401, "unauthenticated", "Sign in to Vivid before downloading.");
    const appCheck = request.headers.get("X-Firebase-AppCheck") || "";
    const appIds = new Set(String(env.VIVID_ANDROID_FIREBASE_APP_IDS || env.VIVID_ANDROID_FIREBASE_APP_ID || "").split(",").map(x => x.trim()).filter(Boolean));
    if (!appCheck || appIds.size === 0) throw new AnimePremiumError(403, "native-app-check-required", "This Android app is not registered for secure Vivid access yet.");
    const appClaims = await verifyAppCheckToken(appCheck);
    if (!appIds.has(appClaims.sub)) throw new AnimePremiumError(403, "native-app-check-app-mismatch", "This Android app could not be verified.");

    const { db, projectId, serviceAccount } = getPremiumServices(env);
    const claims = await verifyFirebaseIdToken(match[1], projectId, serviceAccount, true);
    const isAnonymousGuest = claims.firebase?.sign_in_provider === "anonymous" && !claims.email;
    if (!isAnonymousGuest && claims.email_verified !== true) throw new AnimePremiumError(403, "email-not-verified", "Verify your Vivid email before downloading.");
    await enforceRateLimit(db, claims.uid, "offline-download", 120, 60 * 60 * 1000);
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) throw new AnimePremiumError(413, "request-too-large", "The download request is too large.");
    let body;
    try { body = JSON.parse(raw); } catch { throw new AnimePremiumError(400, "invalid-request", "A valid offline-download request is required."); }
    const action = String(body.action || "authorize");
    const profileId = String(body.profileId || "").trim().slice(0, 128);
    if (!profileId) throw new AnimePremiumError(400, "invalid-profile", "Choose a Vivid profile before downloading.");
    if (isAnonymousGuest && profileId !== "guest") {
      throw new AnimePremiumError(403, "guest-profile-invalid", "Guest downloads must use the device guest session.");
    }
    if (!isAnonymousGuest && profileId === "guest") {
      throw new AnimePremiumError(403, "profile-required", "Choose a Vivid profile before downloading.");
    }
    // Guest downloads use a Firebase anonymous identity and remain device-local.
    // They do not create a household profile or bypass App Check/provider rights.
    const profileData = isAnonymousGuest
      ? { isKids: false, downloadsDisabled: false }
      : await requireUnlockedProfile(db, claims, profileId);
    if (profileData.downloadsDisabled === true) {
      throw new AnimePremiumError(403, "profile-downloads-disabled", "Offline downloads are disabled for this profile.");
    }
    const now = Date.now();
    let contentId;
    let requestedReleaseId = String(body.releaseId || "").trim().slice(0, 100);
    let priorGrant = null;
    if (action === "authorize" || action === "list") {
      contentId = String(body.contentId || "").trim();
      if (!/^[A-Za-z0-9_:-]{1,180}$/.test(contentId)) throw new AnimePremiumError(400, "invalid-content", "A valid title is required.");
    } else if (action === "validate") {
      priorGrant = await verifyGrant(body.grant, env);
      if (priorGrant.uid !== claims.uid) throw new AnimePremiumError(403, "grant-owner-mismatch", "This offline permission belongs to another Vivid account.");
      if (profileId !== String(priorGrant.profileId || "")) {
        throw new AnimePremiumError(403, "grant-profile-mismatch", "This offline permission belongs to another Vivid profile.");
      }
      contentId = priorGrant.contentId;
      requestedReleaseId = priorGrant.releaseId || "default";
    } else {
      throw new AnimePremiumError(400, "invalid-action", "The offline-download action is not supported.");
    }
    const mediaIdentity = parseOfflineContentIdentity(contentId);
    if (!mediaIdentity) throw new AnimePremiumError(400, "invalid-content", "Use a valid Vivid movie, series, season or episode identifier.");
    if (isAnonymousGuest && mediaIdentity.mediaType !== "movie") {
      throw new AnimePremiumError(403, "guest-movie-downloads-only", "Guest downloads are available for eligible movies. Choose a movie to continue.");
    }
    // Anime is a subscription-only catalogue. Enforce this server-side for
    // movie, series, season and episode release listing, grant creation and
    // grant revalidation; never trust a client-supplied isAnime flag.
    if (mediaIdentity.mediaType === "movie" || mediaIdentity.mediaType === "tv") {
      const metadataUrl = new URL("https://api.themoviedb.org/3/" + mediaIdentity.mediaType + "/" + mediaIdentity.tmdbId);
      metadataUrl.searchParams.set("api_key", VIVID_CONFIG.api.tmdbApiKey);
      let metadataResponse;
      try { metadataResponse = await fetch(metadataUrl.toString(), { signal: AbortSignal.timeout(7000) }); }
      catch { throw new AnimePremiumError(503, "anime-catalogue-unavailable", "Vivid could not verify this title's catalogue category. Please retry."); }
      if (!metadataResponse.ok) throw new AnimePremiumError(503, "anime-catalogue-unavailable", "Vivid could not verify this title's catalogue category. Please retry.");
      const metadata = await metadataResponse.json().catch(() => null);
      if (metadata && isAnimeMetadata(metadata)) {
        if (isAnonymousGuest) {
          throw new AnimePremiumError(403, "guest-anime-download-unavailable", "Guest downloads are available for eligible movies. Sign in to use Anime Premium downloads.");
        }
        const membershipSnapshot = await db.collection("animePremiumMemberships").doc(claims.uid).get();
        const membership = membershipSnapshot.exists ? membershipSnapshot.data() : null;
        if (!hasPremiumMembership(claims, membership, env)) {
          throw new AnimePremiumError(403, "premium-membership-required", "An active Vivid Anime Premium membership is required to download anime.");
        }
      }
    }
    const snapshot = await db.collection("offlineDownloadAuthorizations").doc(contentId).get();
    const record = snapshot.exists ? snapshot.data() : null;
    if (profileData.isKids === true && record?.kidsAllowed !== true) {
      throw new AnimePremiumError(403, "kids-offline-not-authorized", "This title has not been approved for offline viewing on a Kids profile.");
    }
    if (action === "list") {
      const releases = listReleaseOptions(record, contentId, now);
      if (!releases.length) throw new AnimePremiumError(404, "offline-no-releases", "No approved offline download options are available for this title.");
      return response({ ok: true, title: String(record.title || contentId), releases }, 200, origin, env);
    }
    if (action === "authorize" && !requestedReleaseId) {
      const releases = listReleaseOptions(record, contentId, now);
      if (releases.length !== 1) throw new AnimePremiumError(409, "release-selection-required", "Choose a download quality before continuing.");
      requestedReleaseId = releases[0].id;
    }
    const source = sourceFromRecord(record, contentId, now, requestedReleaseId || "default");
    const sourceHash = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", json({
      url: source.sourceUrl, version: source.sourceVersion, sourceType: source.sourceType,
      allowedHosts: source.allowedHosts, headers: source.headers, fileName: source.fileName, mimeType: source.mimeType,
      quality: source.quality, sizeBytes: source.sizeBytes, sha256: source.sha256
    }))));
    if (action === "validate") {
      const prior = await verifyGrant(body.grant, env);
      if (prior.providerId !== source.providerId || prior.sourceType !== source.sourceType ||
          prior.releaseId !== source.releaseId || prior.sourceHash !== sourceHash) {
        throw new AnimePremiumError(403, "offline-source-changed", "The provider changed this download. Request a fresh offline permission.");
      }
    }
    const expiresAt = Math.min(now + GRANT_TTL_MS, source.rightsExpiresAt);
    const grantPayload = {
      v: 1, uid: claims.uid, contentId, profileId,
      providerId: source.providerId, sourceType: source.sourceType, releaseId: source.releaseId,
      sourceHash,
      exp: expiresAt, iat: now
    };
    const grant = await signGrant(grantPayload, env);
    return response({ ok: true, grant, expiresAt, source }, 200, origin, env);
  } catch (error) {
    const status = error instanceof AnimePremiumError ? error.status : 500;
    if (status === 500) console.error("Vivid download authorization failed:", error?.message || error);
    return response({ ok: false, code: error?.code || "download-authorization-failed",
      message: error instanceof AnimePremiumError ? error.message : "Vivid could not verify offline-download permission." }, status, origin, env);
  }
}
