import { Timestamp } from "@ljoukov/firebase-admin-cloudflare/firestore";
import {
  allowedOrigin, AnimePremiumError, getPremiumServices, jsonResponse
} from "../lib/anime-premium-service.js";
import {
  serviceAccountAccessToken, verifyAppCheckToken, verifyFirebaseIdToken
} from "../lib/firebase-token-verification.js";

const VERIFY_CONTINUE_URL = "https://vivid-cinema.pages.dev/verify-email.html";
const ALLOWED_RETURN_DESTINATIONS = new Set(["anime-premium.html", "anime-premium-membership.html"]);
const MIN_RESEND_INTERVAL_MS = 60_000;

function continueUrl(body) {
  const requested = typeof body?.returnTo === "string" ? body.returnTo : "";
  if (!ALLOWED_RETURN_DESTINATIONS.has(requested)) return VERIFY_CONTINUE_URL;
  const url = new URL(VERIFY_CONTINUE_URL);
  url.searchParams.set("returnTo", requested);
  return url.toString();
}
function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}
function emailHtml({ displayName, verificationLink }) {
  const name = escapeHtml(displayName || "there");
  const link = escapeHtml(verificationLink);
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"></head>',
    '<body style="margin:0;padding:0;background:#08090b;color:#f5f7fa;font-family:Arial,Helvetica,sans-serif">',
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0">Verify your email to finish setting up Vivid Cinema.</div>',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#08090b;padding:36px 12px"><tr><td align="center">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#111318;border:1px solid #262a33;border-radius:20px;overflow:hidden">',
    '<tr><td style="padding:30px 32px 12px;text-align:center"><div style="font-size:13px;letter-spacing:3px;text-transform:uppercase;color:#aeb5c2;font-weight:700">VIVID CINEMA</div><div style="height:3px;width:54px;background:#f5f7fa;margin:18px auto 0;border-radius:4px"></div></td></tr>',
    '<tr><td style="padding:22px 32px 36px"><h1 style="font-size:28px;line-height:1.2;margin:0 0 18px;color:#fff">One quick step, ' + name + '.</h1>',
    '<p style="font-size:16px;line-height:1.7;color:#c4c9d2;margin:0 0 14px">Welcome to Vivid Cinema. Verify your email address to finish setting up your account.</p>',
    '<p style="font-size:16px;line-height:1.7;color:#c4c9d2;margin:0 0 26px">Tap the button below to confirm your email securely.</p>',
    '<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 auto 24px"><tr><td align="center" bgcolor="#f5f7fa" style="border-radius:10px"><a href="' + link + '" target="_blank" rel="noopener" style="display:inline-block;padding:15px 26px;color:#08090b;text-decoration:none;font-size:15px;font-weight:700;border-radius:10px">Verify My Email</a></td></tr></table>',
    '<p style="font-size:13px;line-height:1.6;color:#969eaa;margin:0 0 8px">If the button doesn’t open, copy this link into your browser:</p><p style="font-size:12px;line-height:1.6;word-break:break-all;margin:0 0 24px"><a href="' + link + '" style="color:#cdd3dd">' + link + '</a></p>',
    '<div style="height:1px;background:#2b2f38;margin:24px 0"></div><p style="font-size:13px;line-height:1.6;color:#969eaa;margin:0">If you didn’t create a Vivid Cinema account, you can safely ignore this email.</p></td></tr></table>',
    '<p style="font-size:11px;line-height:1.6;color:#777f8c;margin:18px 0 0">Vivid Cinema · Discover your next favourite</p></td></tr></table></body></html>'
  ].join("");
}
function emailText({ displayName, verificationLink }) {
  return "Hi " + (displayName || "there") + ",\n\nWelcome to Vivid Cinema. Verify your email address to finish setting up your account:\n\n" +
    verificationLink + "\n\nIf you didn't create a Vivid Cinema account, you can ignore this email.\n\n— Vivid Cinema Team";
}
function response(payload, status, origin, env) {
  return jsonResponse(payload, status, origin || "", env);
}

export async function onRequestOptions({ request, env }) {
  const origin = request.headers.get("Origin") || "";
  if (!origin || !allowedOrigin(origin, env)) return response({ ok: false, code: "origin-not-allowed" }, 403, "", env);
  return new Response(null, { status: 204, headers: {
    "Access-Control-Allow-Origin": origin,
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
  const authorization = request.headers.get("Authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return response({ ok: false, code: "missing-token", message: "Sign in and try again." }, 401, origin, env);

  try {
    if (native) {
      const token = request.headers.get("X-Firebase-AppCheck") || "";
      const expectedAppIds = new Set(String(env.VIVID_ANDROID_FIREBASE_APP_IDS || env.VIVID_ANDROID_FIREBASE_APP_ID || "").split(",").map(value => value.trim()).filter(Boolean));
      if (!token || expectedAppIds.size === 0) throw new AnimePremiumError(403, "native-app-check-required", "This Android app is not registered for secure Vivid access yet.");
      try {
        const appClaims = await verifyAppCheckToken(token);
        if (!expectedAppIds.has(appClaims.sub)) throw new AnimePremiumError(403, "native-app-check-app-mismatch", "This Android app could not be verified.");
      } catch (error) {
        if (error instanceof AnimePremiumError) throw error;
        throw new AnimePremiumError(403, "native-app-check-invalid", "This Android app could not be verified.");
      }
    }
    const { db, projectId, serviceAccount } = getPremiumServices(env);
    let claims;
    try { claims = await verifyFirebaseIdToken(match[1], projectId, serviceAccount); }
    catch (error) { throw new AnimePremiumError(401, error?.code || "invalid-id-token", "Your Vivid sign-in needs refreshing. Please sign in again."); }
    if (claims.firebase?.sign_in_provider !== "password") {
      throw new AnimePremiumError(403, "password-account-required", "Email verification is only available for email-and-password accounts.");
    }
    if (!claims.email) throw new AnimePremiumError(400, "email-missing", "This account has no email address.");
    if (claims.email_verified === true) return response({ ok: true, alreadyVerified: true }, 200, origin, env);

    const raw = await request.text();
    if (raw.length > 4096) throw new AnimePremiumError(413, "invalid-request", "This verification request is too large.");
    let body = {};
    if (raw.trim()) {
      try { body = JSON.parse(raw); } catch { throw new AnimePremiumError(400, "invalid-request", "A valid verification request is required."); }
    }
    const rateRef = db.collection("emailVerificationRateLimits").doc(claims.uid);
    const now = Date.now();
    const allowed = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(rateRef);
      const lastSentAt = snapshot.exists ? Number(snapshot.data()?.lastSentAtMs || 0) : 0;
      if (now - lastSentAt < MIN_RESEND_INTERVAL_MS) return false;
      transaction.set(rateRef, { lastSentAtMs: now, updatedAt: Timestamp.fromMillis(now) }, { merge: true });
      return true;
    });
    if (!allowed) throw new AnimePremiumError(429, "rate-limited", "Please wait a minute before requesting another verification email.");

    const accessToken = await serviceAccountAccessToken(serviceAccount);
    const linkResponse = await fetch("https://identitytoolkit.googleapis.com/v1/projects/" +
      encodeURIComponent(projectId) + "/accounts:sendOobCode", {
      method: "POST",
      headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
      body: JSON.stringify({
        requestType: "VERIFY_EMAIL",
        email: claims.email,
        continueUrl: continueUrl(body),
        returnOobLink: true,
        canHandleCodeInApp: false,
        androidPackageName: "com.vividcinema.app"
      }),
      signal: AbortSignal.timeout(12_000)
    });
    const linkData = await linkResponse.json().catch(() => ({}));
    if (!linkResponse.ok || typeof linkData.oobLink !== "string" || !linkData.oobLink) {
      console.error("Vivid verification action-link generation failed", { status: linkResponse.status, code: linkData.error?.message || "unknown" });
      throw new AnimePremiumError(502, "verification-link-failed", "We couldn't prepare the verification email right now. Please try again.");
    }

    const apiKey = String(env.RESEND_API_KEY || "").trim();
    const from = String(env.VIVID_EMAIL_FROM || "").trim();
    if (!apiKey || !from) throw new Error("Resend email settings are not configured.");
    const mailResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        from, to: [claims.email], subject: "Verify your email · Vivid Cinema",
        html: emailHtml({ displayName: claims.name || "", verificationLink: linkData.oobLink }),
        text: emailText({ displayName: claims.name || "", verificationLink: linkData.oobLink })
      }),
      signal: AbortSignal.timeout(12_000)
    });
    if (!mailResponse.ok) {
      console.error("Vivid verification email provider rejected request", { status: mailResponse.status });
      throw new AnimePremiumError(502, "email-send-failed", "We couldn't send the verification email right now. Please try again in a minute.");
    }
    return response({ ok: true, sent: true }, 200, origin, env);
  } catch (error) {
    const status = error instanceof AnimePremiumError ? error.status : 500;
    if (status >= 500) console.error("Vivid Cloudflare verification email failed", {
      code: String(error?.code || "email-service-error").slice(0, 100),
      message: String(error?.message || "unknown").slice(0, 500)
    });
    return response({
      ok: false,
      code: error?.code || "email-service-error",
      message: status < 500 ? error.message : "We couldn't send the verification email right now. Please try again in a minute."
    }, status, origin, env);
  }
}
