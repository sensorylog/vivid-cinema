import { isExplicitSexualSearchIntent, isExplicitlyAdultTitle } from "./adult-content-policy.js";

const ADULT_AD = Object.freeze({
  key: "3365f2ab8b27755134ccdf4d3c3c9d34",
  src: "https://bancadeltempoidea.org/22/3365f2ab8b27755134ccdf4d3c3c9d34",
  width: 300,
  height: 250
});

const ELIGIBLE_BROWSING_PAGES = new Set([
  "landing", "home", "discover", "collection", "for-you", "anime", "news", "person", "title"
]);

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

async function isAdultAdsAllowed() {
  // Adult-sponsored creatives are disabled in the native Android app only.
  if (/VividCinemaAndroid/i.test(navigator.userAgent)) return false;
  if (hasPrivacyOptOut()) return false;
  try {
    await waitForProfileGate();
    if (window.vividKidsMode === true ||
        document.documentElement.dataset.vividKids === "true" ||
        document.body?.dataset.vividKids === "true") return false;
    // The Firebase token is consulted only to suppress Kids profiles; it is
    // not used as age verification or as a prerequisite for ordinary users.
    const { auth } = await import("./firebase.js");
    if (typeof auth.authStateReady === "function") await auth.authStateReady();
    const user = auth.currentUser;
    if (user && !user.isAnonymous) {
      const token = await user.getIdTokenResult();
      if (token.claims?.isKids === true) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function removeSearchBanner() {
  const slot = document.getElementById("vivid-adult-sponsored-search");
  if (slot) slot.remove();
  if (activePlacement === slot) activePlacement = null;
}

function setCreativeBlur(slot, blurred) {
  if (!slot) return;
  slot.dataset.adBlurred = blurred ? "true" : "false";
  const creative = slot.querySelector(".vivid-adult-sponsored__creative");
  if (!creative) return;
  const existingButton = creative.querySelector(".vivid-adult-sponsored__sensitive");
  if (!blurred) {
    existingButton?.remove();
    slot.dataset.adRevealed = "true";
    return;
  }
  slot.dataset.adRevealed = "false";
  if (existingButton) return;
  const reveal = document.createElement("button");
  reveal.type = "button";
  reveal.className = "vivid-adult-sponsored__sensitive";
  reveal.setAttribute("aria-label", "View adult-sponsored content");
  reveal.innerHTML = '<span class="vivid-adult-sponsored__sensitive-icon" aria-hidden="true">◉</span><strong>Explicit content</strong><span class="vivid-adult-sponsored__sensitive-copy">Vivid has blurred this adult-sponsored content to help protect your browsing experience.</span><span class="vivid-adult-sponsored__sensitive-action">View content</span>';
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
  slot.innerHTML = '<div class="vivid-adult-sponsored__label">Adult sponsored</div><div class="vivid-adult-sponsored__creative" aria-label="Sponsored advertisement"></div>';

  const creative = slot.querySelector(".vivid-adult-sponsored__creative");
  const updateScale = () => {
    const scale = Math.min(1, Math.max(0.5, (window.innerWidth - 36) / ADULT_AD.width));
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

  const loadCreative = () => {
    if (!slot.isConnected || slot.dataset.adRequested === "true") return;
    slot.dataset.adRequested = "true";
    const previousOptions = window.atOptions;
    const options = { key: ADULT_AD.key, format: "iframe", height: ADULT_AD.height, width: ADULT_AD.width, params: {} };
    window.atOptions = options;
    const script = document.createElement("script");
    script.async = true;
    script.dataset.cfasync = "false";
    script.setAttribute("fetchpriority", "low");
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
    slot.dataset.adState = "requested";
  };

  // Keep third-party requests off the critical path until the sponsored slot
  // approaches the viewport. The blurred creative remains non-interactive.
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        loadCreative();
      }
    }, { rootMargin: "420px 0px", threshold: 0.01 });
    observer.observe(slot);
  } else {
    loadCreative();
  }
}

async function handleSearchResults(event) {
  const query = event.detail?.query || "";
  const items = Array.isArray(event.detail?.items) ? event.detail.items : [];
  const explicitAdultSearch = isExplicitSexualSearchIntent(query) && items.some(isExplicitlyAdultTitle);
  if (!explicitAdultSearch || !await isAdultAdsAllowed()) {
    removeSearchBanner();
    return;
  }
  // Search inventory is shown only for an explicit sexual-content query with
  // at least one adult-flagged catalogue result, and is unblurred in that context.
  mountAdultBanner("search", { blurred: false });
}

window.addEventListener("vivid:search-results-ready", event => {
  void handleSearchResults(event);
});

window.addEventListener("vivid:title-ready", async () => {
  if (!await isAdultAdsAllowed()) return;
  mountAdultBanner("title", { blurred: true });
});

async function initAdultBrowsingPlacement() {
  const page = document.body?.dataset.vividPage || "";
  if (!ELIGIBLE_BROWSING_PAGES.has(page) || page === "title") return;
  if (!await isAdultAdsAllowed()) return;
  mountAdultBanner(page, { blurred: true });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => { void initAdultBrowsingPlacement(); }, { once: true });
} else {
  void initAdultBrowsingPlacement();
}

export { isExplicitSexualSearchIntent, isExplicitlyAdultTitle };
