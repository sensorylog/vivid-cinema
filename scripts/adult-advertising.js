import { isExplicitSexualSearchIntent, isExplicitlyAdultTitle } from "./adult-content-policy.js";

const ADULT_AD = Object.freeze({
  key: "d7eb6eecb2e0385e9cc5c79f07aad65c",
  src: "https://bancadeltempoidea.org/22/d7eb6eecb2e0385e9cc5c79f07aad65c",
  width: 468,
  height: 60
});

let eligibilityPromise = null;
let activePlacement = null;

async function waitForProfileGate() {
  if (window.vividProfileGateReady === true) return;
  await new Promise(resolve => window.addEventListener("vivid:profile-gate-ready", resolve, { once: true }));
}

export async function isVerifiedAdultAdsEligible() {
  if (navigator.globalPrivacyControl === true || navigator.doNotTrack === "1" || window.doNotTrack === "1") return false;
  if (eligibilityPromise) return eligibilityPromise;
  eligibilityPromise = (async () => {
    try {
      await waitForProfileGate();
      if (window.vividKidsMode === true || document.documentElement.dataset.vividKids === "true") return false;
      const { auth } = await import("./firebase.js");
      if (typeof auth.authStateReady === "function") await auth.authStateReady();
      const user = auth.currentUser;
      if (!user || user.isAnonymous) return false;
      // A trusted server must issue this claim only after its 18+ verification flow.
      // Client-side profile fields and browser storage are not accepted as proof.
      const token = await user.getIdTokenResult(true);
      return token.claims?.adultAdsEligible === true && token.claims?.isKids !== true;
    } catch {
      return false;
    }
  })();
  const eligible = await eligibilityPromise;
  if (!eligible) eligibilityPromise = null;
  return eligible;
}

function hasPrivacyOptOut() {
  return navigator.globalPrivacyControl === true || navigator.doNotTrack === "1" || window.doNotTrack === "1";
}

function mountAdultBanner(surface) {
  if (activePlacement && !activePlacement.isConnected) activePlacement = null;
  if (activePlacement || hasPrivacyOptOut()) return;
  if (window.vividKidsMode === true || document.documentElement.dataset.vividKids === "true") return;
  const page = document.body?.dataset.vividPage || "";
  if (!["search", "title", "watch"].includes(page)) return;
  if (page === "watch") {
    const params = new URLSearchParams(location.search);
    if (params.get("roomMode") === "1" || params.has("roomId")) return;
  }
  const id = "vivid-adult-sponsored-" + surface;
  if (document.getElementById(id)) return;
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
  if (page === "search") {
    const root = document.getElementById("search-page-content");
    if (!root) return;
    root.append(slot);
  } else {
    const footer = document.querySelector("footer");
    if (!footer?.parentNode) return;
    footer.parentNode.insertBefore(slot, footer);
  }
  activePlacement = slot;

  const previousOptions = window.atOptions;
  const options = { key: ADULT_AD.key, format: "iframe", height: ADULT_AD.height, width: ADULT_AD.width, params: {} };
  window.atOptions = options;
  const script = document.createElement("script");
  script.async = true;
  script.dataset.cfasync = "false";
  script.referrerPolicy = "no-referrer-when-downgrade";
  script.src = ADULT_AD.src;
  script.onload = () => {
    slot.dataset.adState = "loaded";
    if (window.atOptions === options) {
      if (previousOptions === undefined) delete window.atOptions;
      else window.atOptions = previousOptions;
    }
  };
  script.onerror = () => {
    slot.remove();
    activePlacement = null;
    if (window.atOptions === options) {
      if (previousOptions === undefined) delete window.atOptions;
      else window.atOptions = previousOptions;
    }
  };
  creative.append(script);
}

window.addEventListener("vivid:search-results-ready", event => {
  const query = event.detail?.query || "";
  const items = Array.isArray(event.detail?.items) ? event.detail.items : [];
  if (!isExplicitSexualSearchIntent(query) || !items.some(isExplicitlyAdultTitle)) return;
  void isVerifiedAdultAdsEligible().then(eligible => { if (eligible) mountAdultBanner("search"); });
});

window.addEventListener("vivid:title-ready", event => {
  if (!isExplicitlyAdultTitle(event.detail?.title)) return;
  void isVerifiedAdultAdsEligible().then(eligible => { if (eligible) mountAdultBanner("title"); });
});

window.addEventListener("vivid:watch-title-ready", event => {
  if (!isExplicitlyAdultTitle(event.detail?.title)) return;
  void isVerifiedAdultAdsEligible().then(eligible => { if (eligible) mountAdultBanner("watch"); });
});

export { isExplicitSexualSearchIntent, isExplicitlyAdultTitle };
