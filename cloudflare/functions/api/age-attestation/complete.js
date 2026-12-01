import {
  AgeAttestationError, ageJson, validateAgeOrigin, getAgeAttestationConfig,
  requireAgeAttestationUser, verifyAgeAttestationState, fetchYotiAgeResult,
  isPassingYotiAgeResult, grantAdultAdsEligibility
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
    if (raw.length > 8192) throw new AgeAttestationError(413, "request-too-large", "The age-verification request is too large.");
    let body;
    try { body = JSON.parse(raw); }
    catch { throw new AgeAttestationError(400, "invalid-request", "The age-verification request could not be read."); }
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        !/^[0-9a-f-]{36}$/i.test(body.sessionId || "") || typeof body.state !== "string") {
      throw new AgeAttestationError(400, "invalid-request", "The age-verification session is invalid. Please restart.");
    }

    const config = getAgeAttestationConfig(env);
    const user = await requireAgeAttestationUser(request, config);
    const state = await verifyAgeAttestationState(body.state, {
      uid: user.uid,
      secret: config.stateSecret
    });
    const result = await fetchYotiAgeResult(body.sessionId, config);

    if (result?.status === "PENDING" || result?.status === "IN_PROGRESS") {
      return ageJson({ ok: false, pending: true, code: "age-verification-pending", message: "Your verification is still processing. Please wait a moment and check again." }, 202, origin, env);
    }
    if (!isPassingYotiAgeResult(result, body.sessionId, config, state)) {
      throw new AgeAttestationError(403, "age-verification-not-passed", "The provider did not confirm that you are 18 or older. Adult-sponsored content remains locked.");
    }

    const eligibility = await grantAdultAdsEligibility(user.uid, config);
    return ageJson({
      ok: true,
      adultAdsEligible: true,
      expiresAt: eligibility.expiresAt
    }, 200, origin, env);
  } catch (error) {
    const status = error.status || (error.code === "auth/internal-error" ? 503 : 500);
    return ageJson({
      ok: false,
      code: error.code || "age-attestation/unavailable",
      message: error.message || "Vivid could not confirm the age-verification result. Please retry."
    }, status, origin, env);
  }
}
