import {
  ageJson, ageOptionsResponse, validateAgeOrigin, getAgeAttestationConfig
} from "../../lib/age-attestation.js";

export function onRequestOptions({ request, env }) {
  const origin = request.headers.get("Origin") || "";
  try {
    validateAgeOrigin(request, env);
    return ageOptionsResponse(origin, env);
  } catch (error) {
    return ageJson({ ok: false, code: error.code || "origin-not-allowed" }, error.status || 403, "", env);
  }
}

export function onRequestGet({ request, env }) {
  const origin = request.headers.get("Origin") || new URL(request.url).origin;
  try {
    validateAgeOrigin(request, env);
  } catch (error) {
    return ageJson({ ok: false, code: "origin-not-allowed" }, error.status || 403, "", env);
  }
  try {
    getAgeAttestationConfig(env);
    return ageJson({ ok: true, available: true }, 200, origin, env);
  } catch {
    // Do not reveal which production secret or legal prerequisite is missing.
    return ageJson({ ok: true, available: false }, 200, origin, env);
  }
}
