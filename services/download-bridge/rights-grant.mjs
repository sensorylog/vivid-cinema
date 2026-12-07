import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const ISSUER = "vivid-cinema-rights";
const AUDIENCE = "vivid-download-control-plane";
const HASH = /^(?:[a-f0-9]{40}|[a-z2-7]{32})$/i;
const SOURCE_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function signature(value, secret) {
  return createHmac("sha256", secret).update(value).digest("base64url");
}

function validSecret(secret) {
  return typeof secret === "string" && Buffer.byteLength(secret, "utf8") >= 32;
}

export function signDownloadRightsGrant({
  ownerId,
  contentId,
  mediaKind,
  infoHash,
  fileIndex,
  sourceId,
  secret,
  now = Date.now(),
  ttlSeconds = 300,
  nonce = randomBytes(24).toString("base64url")
}) {
  if (!validSecret(secret)) throw new Error("VIVID_DOWNLOAD_RIGHTS_SECRET must be at least 32 bytes.");
  if (typeof ownerId !== "string" || !ownerId || ownerId.length > 160) throw new Error("A valid owner ID is required.");
  if (typeof contentId !== "string" || !contentId.trim() || contentId.length > 128) throw new Error("A valid content ID is required.");
  if (!["movie", "episode"].includes(mediaKind)) throw new Error("A valid media kind is required.");
  if (typeof infoHash !== "string" || !HASH.test(infoHash)) throw new Error("A valid torrent info hash is required.");
  if (!Number.isSafeInteger(fileIndex) || fileIndex < 0) throw new Error("A valid selected file index is required.");
  if (typeof sourceId !== "string" || !SOURCE_ID.test(sourceId)) throw new Error("A valid authorized source ID is required.");

  const issuedAt = Math.floor(now / 1000);
  const ttl = Math.max(30, Math.min(600, Math.floor(Number(ttlSeconds) || 300)));
  const claims = {
    iss: ISSUER,
    aud: AUDIENCE,
    sub: ownerId,
    contentId: contentId.trim(),
    mediaKind,
    infoHash: infoHash.toLowerCase(),
    fileIndex,
    sourceId: sourceId.toLowerCase(),
    scope: "download",
    iat: issuedAt,
    exp: issuedAt + ttl,
    jti: nonce
  };
  const encoded = encode(claims);
  return encoded + "." + signature(encoded, secret);
}

export function verifyDownloadRightsGrant(token, {
  ownerId,
  contentId,
  mediaKind,
  infoHash,
  fileIndex,
  secret,
  allowedSourceIds = [],
  now = Date.now()
} = {}) {
  if (!validSecret(secret) || typeof token !== "string" || token.length > 4096) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = Buffer.from(signature(parts[0], secret));
  const supplied = Buffer.from(parts[1]);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return null;

  let claims;
  try { claims = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")); }
  catch { return null; }

  const nowSeconds = Math.floor(now / 1000);
  const allowed = new Set(allowedSourceIds.map(value => String(value).trim().toLowerCase()).filter(Boolean));
  if (claims?.iss !== ISSUER || claims?.aud !== AUDIENCE || claims?.scope !== "download") return null;
  if (claims.sub !== ownerId || claims.contentId !== contentId || claims.mediaKind !== mediaKind) return null;
  if (typeof infoHash !== "string" || claims.infoHash !== infoHash.toLowerCase() || claims.fileIndex !== fileIndex) return null;
  if (typeof claims.sourceId !== "string" || !allowed.has(claims.sourceId)) return null;
  if (!Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp)) return null;
  if (claims.iat > nowSeconds + 30 || claims.exp <= nowSeconds || claims.exp - claims.iat > 600 || claims.exp <= claims.iat) return null;
  if (typeof claims.jti !== "string" || claims.jti.length < 24 || claims.jti.length > 128) return null;
  return claims;
}
