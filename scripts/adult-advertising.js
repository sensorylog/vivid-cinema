import { isExplicitSexualSearchIntent, isExplicitlyAdultTitle } from "./adult-content-policy.js";

const ADULT_AD = Object.freeze({
  key: "d7eb6eecb2e0385e9cc5c79f07aad65c",
  src: "https://bancadeltempoidea.org/22/d7eb6eecb2e0385e9cc5c79f07aad65c",
  width: 468,
  height: 60
});

const ELIGIBLE_BROWSING_PAGES = new Set([
  "landing", "home", "discover", "collection", "for-you", "anime", "news", "person", "title"
]);

let eligibilityPromise = null;
let activePlacement = null;

async function waitForProfileGate() {
  if (document.body?.dataset.vividPage === "landing" || window.vividProfileGateReady === true) return;
  await new Promise(resolve => {
    if (window.vividProfileGateReady === true) return resolve();
    window.addEventListener("vivid:profile-gate-ready", resolve, { once: true });
  });
}

function hasPrivacyOptOut() {
  return navigator.globalPrivacyControl === true ||
    navigator.doNotTrack === "1" ||
    window.doNotTrack === "1";
}

async function isAdultAdFeatureEnabled() {
  const cacheKey = "vivid:adult-ads-enabled:v1";
  try {
    const cached = JSON.parse(sessionStorage.getItem(cacheKey) || "null");
    if (cached && cached.expiresAt > Date.now()) return cached.enabled === true;
  } catch {}
  try {
    const response = await fetch("https://vivid-cinema.pages.dev/api/age-attestation/status", {
      method: "GET",
      credentials: "omit",
      cache: "no-store"
    });
    const result = await response.json().catch(() => ({}));
    const enabled = response.ok && result.available === true;
    // This short session cache stores only feature availability, never age eligibility.
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify({ enabled, expiresAt: Date.now() + 60000 }));
    } catch {}
    return enabled;
  } catch {
    return false;
  }
}

export async function isVerifiedAdultAdsEligible() {
  if (hasPrivacyOptOut()) return false;
  if (eligibilityPromise) return eligibilityPromise;
  eligibilityPromise = (async () => {
    try {
      await waitForProfileGate();
      if (window.vividKidsMode === true ||
          document.documentElement.dataset.vividKids === "true" ||
          document.body?.dataset.vividKids === "true") return false;
      const { auth } = await import("./firebase.js");
      if (typeof auth.authStateReady === "function") await auth.authStateReady();
      const user = auth.currentUser;
      if (!user || user.isAnonymous) return false;
      // Only a trusted server-issued claim from the completed 18+ verification flow qualifies.
      const token = await user.getIdTokenResult(true);
      const verified = token.claims?.adultAdsEligible === true && token.claims?.adultAdsProvider === "yoti" && Number(token.claims?.adultAdsExpiresAt || 0) > Math.floor(Date.now() / 1000) && token.claims?.isKids !== true;
      return verified && await isAdultAdFeatureEnabled();
    } catch {
      return false;
    }
  })();
  return eligibilityPromise;
}

function setCreativeBlur(slot, blurred) {
  if (!slot) return;
  slot.dataset.adBlurred = blurred ? "true" : "false";
  const creative = slot.querySelector(".vivid-adult-sponsored__creative");
  if (!creative) return;
  const existingButton = creative.querySelector(".vivid-adult-sponsored__reveal");
  if (!blurred) {
    existingButton?.remove();
    slot.dataset.adRevealed = "true";
    return;
  }
  slot.dataset.adRevealed = "false";
  if (existingButton) return;
  const reveal = document.createElement("button");
  reveal.type = "button";
  reveal.className = "vivid-adult-sponsored__reveal";
  reveal.textContent = "Tap to reveal";
  reveal.setAttribute("aria-label", "Reveal sponsored creative");
  reveal.addEventListener("click", () => {
    slot.dataset.adBlurred = "false";
    slot.dataset.adRevealed = "true";
    reveal.remove();
  }, { once: true });
  creative.append(reveal);
}

function mountAdultBanner(surface, { blurred = true } = {}) {
  if (activePlacement && !activePlacement.isConnected) activePlacement = null;
  if (hasPrivacyOptOut()) return;
  if (window.vividKidsMode === true ||
      document.documentElement.dataset.vividKids === "true" ||
      document.body?.dataset.vividKids === "true") return;

  const page = document.body?.dataset.vividPage || "";
  if (page !== "search" && !ELIGIBLE_BROWSING_PAGES.has(page)) return;

  const id = page === "search" ? "vivid-adult-sponsored-search" : "vivid-adult-sponsored-" + surface;
  const existing = document.getElementById(id);
  if (existing) {
    activePlacement = existing;
    setCreativeBlur(existing, blurred);
    return;
  }
  if (activePlacement?.isConnected) {
    setCreativeBlur(activePlacement, blurred);
    return;
  }

  const slot = document.createElement("aside");
  slot.className = "vivid-adult-sponsored";
  slot.id = id;
  slot.dataset.adState = "loading";
  slot.setAttribute("aria-label", "Sponsored content");
  slot.innerHTML = '<div class="vivid-adult-sponsored__label">Sponsored</div><div class="vivid-adult-sponsored__creative" aria-label="Sponsored advertisement"></div>';

  const creative = slot.querySelector(".vivid-adult-sponsored__creative");
  const updateScale = () => {
    const scale = Math.min(1, Math.max(0.35, (window.innerWidth - 36) / ADULT_AD.width));
    creative.style.setProperty("--adult-ad-scale", String(scale));
    creative.style.height = (ADULT_AD.height * scale) + "px";
  };
  updateScale();
  window.addEventListener("resize", updateScale, { passive: true });
  setCreativeBlur(slot, blurred);

  if (page === "search") {
    const root = document.getElementById("search-page-content");
    if (!root) return;
    root.append(slot);
  } else {
    const footer = document.querySelector("footer");
    const main = document.querySelector("main");
    if (footer?.parentNode) footer.parentNode.insertBefore(slot, footer);
    else if (main?.parentNode) main.after(slot);
    else document.body?.append(slot);
  }
  if (!slot.isConnected) return;
  activePlacement = slot;

  const previousOptions = window.atOptions;
  const options = { key: ADULT_AD.key, format: "iframe", height: ADULT_AD.height, width: ADULT_AD.width, params: {} };
  window.atOptions = options;
  const script = document.createElement("script");
  script.async = true;
  script.dataset.cfasync = "false";
  script.referrerPolicy = "no-referrer-when-downgrade";
  script.src = ADULT_AD.src;
  const restoreOptions = () => {
    if (window.atOptions === options) {
      if (previousOptions === undefined) delete window.atOptions;
      else window.atOptions = previousOptions;
    }
  };
  script.onload = () => {
    slot.dataset.adState = "loaded";
    restoreOptions();
  };
  script.onerror = () => {
    slot.remove();
    activePlacement = null;
    restoreOptions();
  };
  creative.prepend(script);
}

async function handleSearchResults(event) {
  const query = event.detail?.query || "";
  const items = Array.isArray(event.detail?.items) ? event.detail.items : [];
  if (!await isVerifiedAdultAdsEligible()) return;
  // Only explicit sexual-content searches with matching adult catalogue results
  // may show the creative unblurred. Other browsing/search contexts stay blurred.
  const explicitAdultSearch = isExplicitSexualSearchIntent(query) && items.some(isExplicitlyAdultTitle);
  mountAdultBanner("search", { blurred: !explicitAdultSearch });
}

window.addEventListener("vivid:search-results-ready", event => {
  void handleSearchResults(event);
});

window.addEventListener("vivid:title-ready", async () => {
  if (!await isVerifiedAdultAdsEligible()) return;
  // Title details are ordinary browsing context: always blurred, including adult titles.
  mountAdultBanner("title", { blurred: true });
});

async function initAdultBrowsingPlacement() {
  const page = document.body?.dataset.vividPage || "";
  if (!ELIGIBLE_BROWSING_PAGES.has(page) || page === "title") return;
  if (!await isVerifiedAdultAdsEligible()) return;
  mountAdultBanner(page, { blurred: true });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => { void initAdultBrowsingPlacement(); }, { once: true });
} else {
  void initAdultBrowsingPlacement();
}

export { isExplicitSexualSearchIntent, isExplicitlyAdultTitle };
