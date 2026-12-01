import {
  AgeAttestationError, ageJson, validateAgeOrigin, getAgeAttestationConfig,
  requireAgeAttestationUser, createYotiAgeSession
} from "../../lib/age-attestation.js";
import { optionsResponse } from "../../lib/anime-premium-service.js";

export function onRequestOptions({ request, env }) {
  const origin = request.headers.get("Origin") || "";
  try {
    validateAgeOrigin(request, env);
    return optionsResponse(origin, env);
  } catch (error) {
    return ageJson({ ok: false, code: error.code || "origin-not-allowed", message: error.message }, error.status || 403, "", env);
  }
}

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get("Origin") || "";
  try {
    validateAgeOrigin(request, env);
    const raw = await request.text();
    if (raw.length > 1024) throw new AgeAttestationError(413, "request-too-large", "The age-verification request is too large.");
    if (raw && raw !== "{}") throw new AgeAttestationError(400, "invalid-request", "The age-verification request is invalid.");
    const config = getAgeAttestationConfig(env);
    const user = await requireAgeAttestationUser(request, config);
    // Yoti must return to an HTTPS site origin. Native/local app origins use the primary Pages site.
    const callbackOrigin = origin.startsWith("https://") ? origin : "https://vivid-cinema.pages.dev";
    const session = await createYotiAgeSession({ config, origin: callbackOrigin, uid: user.uid });
    return ageJson({
      ok: true,
      verificationUrl: session.verificationUrl,
      expiresAt: session.expiresAt
    }, 200, origin, env);
  } catch (error) {
    const status = error.status || (error.code === "auth/internal-error" ? 503 : 500);
    return ageJson({
      ok: false,
      code: error.code || "age-attestation/unavailable",
      message: error.message || "Age verification could not be started. Please retry."
    }, status, origin, env);
  }
}
