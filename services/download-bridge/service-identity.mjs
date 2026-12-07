import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

function decodePart(value) {
  try { return Buffer.from(value, "base64url"); } catch { return Buffer.alloc(0); }
}

export function signServiceIdentity({ userId, secret, now = Date.now(), nonce }) {
  const subject = String(userId || "").trim();
  const key = String(secret || "");
  if (!subject || subject.length > 160 || !key || key.length < 32) {
    throw new Error("A verified Vivid user ID and 32-character service secret are required.");
  }
  const payload = Buffer.from(JSON.stringify({
    iss: "vivid-cinema-edge",
    aud: "vivid-download-control-plane",
    sub: subject,
    iat: Math.floor(now / 1000),
    exp: Math.floor(now / 1000) + 60,
    jti: String(nonce || randomUUID())
  })).toString("base64url");
  const signature = createHmac("sha256", key).update(payload).digest("base64url");
  return payload + "." + signature;
}

export function verifyServiceIdentity(token, secret, { now = Date.now(), maxClockSkewSeconds = 15 } = {}) {
  const key = String(secret || "");
  if (!key || key.length < 32 || typeof token !== "string" || token.length > 4096) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const expected = createHmac("sha256", key).update(parts[0]).digest();
  const supplied = decodePart(parts[1]);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
  let claims;
  try { claims = JSON.parse(decodePart(parts[0]).toString("utf8")); } catch { return null; }
  const seconds = Math.floor(now / 1000);
  if (claims?.iss !== "vivid-cinema-edge" ||
      claims?.aud !== "vivid-download-control-plane" ||
      typeof claims.sub !== "string" || !claims.sub.trim() || claims.sub.length > 160 ||
      typeof claims.iat !== "number" || typeof claims.exp !== "number" ||
      claims.iat > seconds + maxClockSkewSeconds ||
      claims.exp < seconds || claims.exp - claims.iat > 60 ||
      typeof claims.jti !== "string" || claims.jti.length < 16 || claims.jti.length > 128) return null;
  return { userId: claims.sub, expiresAt: claims.exp, nonce: claims.jti };
}
