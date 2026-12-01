import { auth } from "./firebase.js";
import { getIdTokenResult } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";

const AGE_API_ORIGIN = "https://vivid-cinema.pages.dev";

const statusEl = document.getElementById("age-status");
const startButton = document.getElementById("age-start");
const loginLink = document.getElementById("age-login");
const params = new URLSearchParams(window.location.search);
const callbackSessionId = params.get("sessionId") || "";
const callbackState = params.get("state") || "";
const cancelled = params.get("cancelled") === "1";
let pendingVerification = null;

function setStatus(message, state = "default") {
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.dataset.state = state;
}
function wait(ms) {
  return new Promise(resolve => window.setTimeout(resolve, ms));
}
async function post(endpoint, user, payload = {}) {
  const idToken = await user.getIdToken(true);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(new URL(endpoint, AGE_API_ORIGIN).toString(), {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: { Authorization: "Bearer " + idToken, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const result = await response.json().catch(() => ({}));
    return { response, result };
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("The secure verification service took too long to respond. Please retry.");
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

async function checkAvailability() {
  try {
    const response = await fetch(new URL("/api/age-attestation/status", AGE_API_ORIGIN).toString(), {
      method: "GET", credentials: "omit", cache: "no-store"
    });
    const result = await response.json().catch(() => ({}));
    return response.ok && result.available === true;
  } catch {
    return false;
  }
}

async function showExistingEligibility(user) {
  const token = await getIdTokenResult(user, true);
  const expiry = Number(token.claims?.adultAdsExpiresAt || 0);
  if (token.claims?.adultAdsEligible === true && token.claims?.adultAdsProvider === "yoti" && expiry > Math.floor(Date.now() / 1000)) {
    setStatus("Your age has already been verified. Adult-sponsored placements are enabled for this account.", "success");
    startButton.hidden = true;
    return true;
  }
  return false;
}

async function completeVerification(user, sessionId, state) {
  pendingVerification = { sessionId, state };
  setStatus("Checking your result securely with the verification provider…");
  for (let attempt = 0; attempt < 3; attempt++) {
    const { response, result } = await post("/api/age-attestation/complete", user, { sessionId, state });
    if (response.ok && result.ok === true && result.adultAdsEligible === true) {
      await user.getIdToken(true);
      pendingVerification = null;
      window.history.replaceState(null, "", window.location.pathname);
      setStatus("Age verified. Adult-sponsored placements are now enabled on your Vivid account.", "success");
      startButton.hidden = true;
      return true;
    }
    if (response.status === 202 && result.pending === true) {
      if (attempt < 2) {
        setStatus("Your document check is still processing. Checking again shortly…");
        await wait(5000);
        continue;
      }
      setStatus("Your check is still processing. You can safely check its status again in a moment.");
      startButton.hidden = false;
      startButton.disabled = false;
      startButton.textContent = "Check verification status";
      return false;
    }
    pendingVerification = null;
    window.history.replaceState(null, "", window.location.pathname);
    throw new Error(result.message || "The provider has not confirmed an 18+ result. Adult placements remain locked.");
  }
  return false;
}

async function initialize() {
  try {
    if (!await checkAvailability()) {
      setStatus("Age verification is not currently available. You can continue using Vivid normally.");
      startButton.disabled = true;
      return;
    }
    if (typeof auth.authStateReady === "function") await auth.authStateReady();
    const user = auth.currentUser;
    if (!user || user.isAnonymous) {
      startButton.disabled = true;
      loginLink.hidden = false;
      setStatus("Sign in to your Vivid account before starting age verification.");
      if (callbackSessionId && callbackState) {
        const returnTo = "age-verification.html?sessionId=" + encodeURIComponent(callbackSessionId) + "&state=" + encodeURIComponent(callbackState);
        loginLink.href = "login.html?returnTo=" + encodeURIComponent(returnTo);
      }
      return;
    }
    if (callbackSessionId && callbackState) {
      startButton.disabled = true;
      await completeVerification(user, callbackSessionId, callbackState);
      return;
    }
    if (cancelled) setStatus("Verification was cancelled. Your Vivid account is unchanged.");
    if (await showExistingEligibility(user)) return;
    const token = await getIdTokenResult(user);
    if (token.claims?.isKids === true || (token.claims?.profileId && token.claims.profileId !== "owner")) {
      setStatus("Switch to the account owner's profile before verifying age.", "error");
      startButton.disabled = true;
      return;
    }
    startButton.disabled = false;
  } catch (error) {
    console.error("Vivid age verification page failed:", error);
    setStatus(error.message || "Age verification is temporarily unavailable. Please retry.", "error");
    startButton.disabled = false;
    if (pendingVerification) startButton.textContent = "Check verification status";
  }
}

startButton?.addEventListener("click", async () => {
  const user = auth.currentUser;
  if (!user || user.isAnonymous || startButton.disabled) return;
  startButton.disabled = true;
  startButton.textContent = "Preparing secure check…";
  setStatus("Preparing your private age-verification session…");
  try {
    if (pendingVerification) {
      await completeVerification(user, pendingVerification.sessionId, pendingVerification.state);
      return;
    }
    const { response, result } = await post("/api/age-attestation/start", user, {});
    if (!response.ok || result.ok !== true || typeof result.verificationUrl !== "string") {
      throw new Error(result.message || "Age verification could not be started. Please retry.");
    }
    window.location.assign(result.verificationUrl);
  } catch (error) {
    console.error("Vivid age verification could not start:", error);
    setStatus(error.message || "Age verification could not be started. Please retry.", "error");
    startButton.disabled = false;
    startButton.textContent = pendingVerification ? "Check verification status" : "Try secure verification again";
  }
});

void initialize();
