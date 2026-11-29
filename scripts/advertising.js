const AD_CONFIG = Object.freeze({
  enabled: true,
  nativeBanner: true,
  socialBar: false, // Vivid's premium ad plan does not use intrusive social bars.
  // A visitor can see up to two native placements on one browsing page,
  // with a conservative session cap across page navigation.
  maxNativeRequestsPerSession: 8,
  maxNativePlacementsPerPage: 2,
  socialBarSrc: "https://bancadeltempoidea.org/14/51cedddacdb3782114144ec932519319",
  // HilltopAds zone: Vivid Cinema Sponsored. Load only on browsing surfaces,
  // with a strict 24-hour browser-side cap. Provider-side frequency is also
  // configured conservatively in the vendor wrapper.
  popunder: Object.freeze({
    enabled: true,
    src: "./scripts/providers/hilltopads-vivid-cinema-sponsored.js?v=1",
    maxScriptLoadsPerVisitorMs: 24 * 60 * 60 * 1000,
    eligiblePages: Object.freeze(["home", "discover", "collection", "for-you", "anime"])
  }),
  nativeBannerUnits: Object.freeze({
    primary: Object.freeze({
      enabled: true,
      src: "https://bancadeltempoidea.org/21/ccca2189b46a42d139aaf46fcf6e4ca9",
      containerId: "container-ccca2189b46a42d139aaf46fcf6e4ca9"
    }),
    // Activate only after a separate Native Banner zone is created in Adsterra.
    // Never duplicate the primary zone's script or container ID.
    secondary: Object.freeze({
      enabled: false,
      src: "",
      containerId: ""
    })
  })
});

const PAGE_PLACEMENTS = Object.freeze({
  home: [
    { key: "primary", unit: "primary", selector: ".vivid-catalogue-explore", position: "after" },
    { key: "secondary", unit: "secondary", selector: "#top-10", position: "after" }
  ],
  discover: [
    { key: "primary", unit: "primary", selector: ".vivid-discovery-results", position: "after" },
    { key: "secondary", unit: "secondary", selector: ".vivid-discovery-filters", position: "after" }
  ],
  collection: [
    { key: "primary", unit: "primary", selector: "#collection-grid", position: "after-parent" },
    { key: "secondary", unit: "secondary", selector: ".vivid-collection-toolbar", position: "after" }
  ],
  "for-you": [
    { key: "primary", unit: "primary", selector: "#recommendation-grid", position: "after-parent" },
    { key: "secondary", unit: "secondary", selector: ".vivid-for-you-controls", position: "after" }
  ],
  anime: [
    { key: "primary", unit: "primary", selector: "#anime-grid", position: "after-parent" },
    { key: "secondary", unit: "secondary", selector: ".vivid-anime-controls", position: "after" }
  ]
});


const SPONSORED_DISPLAY = Object.freeze({
  enabled: true,
  // Publisher-provided responsive display tag. It is loaded only inside a
  // labelled Vivid slot, on the four explicitly approved editorial surfaces.
  src: "https://prizefamily.com/bPXhVus.dEGQlJ0/YTWpcq/qe/mF9/u/ZgUolYk/PtTvcw2zNBzmQG0ZOqTAM/tYN/zIYs3/NwDJQL5LNNwG",
  maxLoadsPerSession: 4,
  placements: Object.freeze({
    landing: Object.freeze({ selector: ".landing-footer", position: "before" }),
    news: Object.freeze({ selector: ".vivid-news-finder", position: "before" }),
    person: Object.freeze({ selector: ".vivid-footer", position: "before" }),
    title: Object.freeze({ selector: ".vivid-footer", position: "before" })
  })
});

const EXCLUDED_PAGES = new Set([
  "watch", "watch-room", "watch-rooms", "live", "login", "auth", "signup",
  "verify-email", "forgot-password", "account", "offline"
]);

function currentPage() {
  return document.body?.dataset.vividPage ||
    location.pathname.split("/").pop()?.replace(/\.html$/i, "") || "home";
}

function nativeRequestCount() {
  try {
    const count = Number(sessionStorage.getItem("vivid:native-ad-requests") || 0);
    return Number.isFinite(count) && count > 0 ? count : 0;
  } catch {
    return 0;
  }
}

function wasPlacementRequested(page, placementKey) {
  try {
    return sessionStorage.getItem(`vivid:native-ad-requested:${page}:${placementKey}`) === "true";
  } catch {
    return false;
  }
}

function markPlacementRequested(page, placementKey) {
  try {
    sessionStorage.setItem(`vivid:native-ad-requested:${page}:${placementKey}`, "true");
    sessionStorage.setItem("vivid:native-ad-requests", String(nativeRequestCount() + 1));
  } catch {}
}

function createNativePlacement(page, placement, index) {
  const unit = AD_CONFIG.nativeBannerUnits[placement.unit];
  if (!unit?.enabled || !unit.src || !unit.containerId) return;
  if (index >= AD_CONFIG.maxNativePlacementsPerPage) return;
  if (nativeRequestCount() >= AD_CONFIG.maxNativeRequestsPerSession) return;
  if (wasPlacementRequested(page, placement.key)) return;

  const anchor = document.querySelector(placement.selector);
  if (!anchor) return;

  const slotId = `vivid-native-ad-slot-${page}-${placement.key}`;
  if (document.getElementById(slotId) || document.getElementById(unit.containerId)) return;

  const slot = document.createElement("aside");
  slot.className = "vivid-ad-slot";
  slot.id = slotId;
  slot.setAttribute("aria-label", "Sponsored content");
  slot.dataset.vividAdSlot = "native";
  slot.dataset.vividAdPlacement = placement.key;
  slot.innerHTML = '<div class="vivid-ad-slot__label">Sponsored</div><div class="vivid-ad-slot__surface"><div class="vivid-ad-slot__loading" aria-hidden="true"></div></div>';

  if (placement.position === "after-parent") anchor.parentElement?.after(slot);
  else anchor.after(slot);
  if (!slot.isConnected) return;

  const load = () => {
    if (!slot.isConnected || slot.dataset.adRequested === "true") return;
    if (nativeRequestCount() >= AD_CONFIG.maxNativeRequestsPerSession) {
      slot.remove();
      return;
    }
    slot.dataset.adRequested = "true";
    markPlacementRequested(page, placement.key);

    const surface = slot.querySelector(".vivid-ad-slot__surface");
    if (!surface) return;
    const container = document.createElement("div");
    container.id = unit.containerId;
    container.className = "vivid-native-ad-container";
    surface.replaceChildren(container);

    const script = document.createElement("script");
    script.async = true;
    script.setAttribute("fetchpriority", "low");
    script.dataset.cfasync = "false";
    script.src = unit.src;
    script.onerror = () => {
      slot.dataset.adState = "unavailable";
      slot.classList.add("is-unavailable");
      slot.setAttribute("aria-hidden", "true");
    };
    script.onload = () => {
      slot.dataset.adState = "loaded";
    };
    surface.append(script);
    slot.dataset.adState = "requested";
  };

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        load();
      }
    }, { rootMargin: "500px 0px", threshold: 0.01 });
    observer.observe(slot);
  } else {
    window.setTimeout(load, 1800);
  }
}

function createNativePlacements() {
  const page = currentPage();
  const placements = PAGE_PLACEMENTS[page];
  if (!AD_CONFIG.enabled || !AD_CONFIG.nativeBanner || !placements || EXCLUDED_PAGES.has(page)) return;
  placements.forEach((placement, index) => createNativePlacement(page, placement, index));
}


function createSponsoredDisplayPlacement(page) {
  const config = SPONSORED_DISPLAY;
  const placement = config.placements[page];
  if (!config.enabled || !placement || EXCLUDED_PAGES.has(page)) return;
  if (navigator.globalPrivacyControl === true || navigator.doNotTrack === "1" || window.doNotTrack === "1") return;

  // Fail closed if session storage is unavailable: the display tag must never
  // become an uncontrolled repeat request loop.
  const countKey = "vivid:sponsored-display:session-count";
  const pageKey = `vivid:sponsored-display:loaded:${page}`;
  let count = 0;
  try {
    count = Number(sessionStorage.getItem(countKey) || 0);
    if (!Number.isFinite(count) || count < 0) count = 0;
    if (count >= config.maxLoadsPerSession || sessionStorage.getItem(pageKey) === "true") return;
  } catch {
    return;
  }

  const anchor = document.querySelector(placement.selector);
  if (!anchor) return;
  const slotId = `vivid-sponsored-display-${page}`;
  if (document.getElementById(slotId)) return;

  const slot = document.createElement("aside");
  slot.id = slotId;
  slot.className = "vivid-ad-slot vivid-sponsored-display-slot";
  slot.setAttribute("aria-label", "Sponsored content");
  slot.dataset.vividAdSlot = "sponsored-display";
  slot.innerHTML =
    '<div class="vivid-ad-slot__label">Sponsored</div>' +
    '<div class="vivid-ad-slot__surface vivid-sponsored-display-slot__surface">' +
      '<div class="vivid-ad-slot__loading" aria-hidden="true"></div>' +
    '</div>';

  if (placement.position === "before") anchor.before(slot);
  else if (placement.position === "after") anchor.after(slot);
  else return;
  if (!slot.isConnected) return;

  const load = () => {
    if (!slot.isConnected || slot.dataset.adRequested === "true") return;
    try {
      const currentCount = Number(sessionStorage.getItem(countKey) || 0);
      if (!Number.isFinite(currentCount) || currentCount >= config.maxLoadsPerSession ||
          sessionStorage.getItem(pageKey) === "true") {
        slot.remove();
        return;
      }
      sessionStorage.setItem(pageKey, "true");
      sessionStorage.setItem(countKey, String(currentCount + 1));
    } catch {
      slot.remove();
      return;
    }

    slot.dataset.adRequested = "true";
    const surface = slot.querySelector(".vivid-sponsored-display-slot__surface");
    if (!surface) { slot.remove(); return; }

    const script = document.createElement("script");
    script.async = true;
    script.setAttribute("fetchpriority", "low");
    script.dataset.cfasync = "false";
    script.settings = {};
    script.referrerPolicy = "no-referrer-when-downgrade";
    script.src = config.src;
    script.onerror = () => slot.remove();
    script.onload = () => {
      slot.dataset.adState = "loaded";
      slot.classList.add("is-loaded");
    };
    surface.replaceChildren(script);
    slot.dataset.adState = "requested";
  };

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        load();
      }
    }, { rootMargin: "360px 0px", threshold: 0.01 });
    observer.observe(slot);
  } else {
    window.setTimeout(load, 1800);
  }
}

function loadSocialBar() {
  const page = currentPage();
  if (!AD_CONFIG.enabled || !AD_CONFIG.socialBar || EXCLUDED_PAGES.has(page) || !PAGE_PLACEMENTS[page]) return;
  if (document.querySelector('script[data-vivid-social-bar="true"]')) return;
  const script = document.createElement("script");
  script.src = AD_CONFIG.socialBarSrc;
  script.async = true;
  script.dataset.cfasync = "false";
  script.dataset.vividSocialBar = "true";
  document.body.append(script);
}

function loadPopunder(page) {
  // Redirecting pop-under ads are disabled in the Windows desktop app only.
  // Native banners and the social bar retain their existing behavior.
  if (window.vividDownloads?.available) return;
  // Respect browser-level privacy signals for this optional third-party popunder.
  if (navigator.globalPrivacyControl === true || navigator.doNotTrack === "1" || window.doNotTrack === "1") return;
  const config = AD_CONFIG.popunder;
  // The provider tag is loaded at most once per browser profile per 24h.
  // This is a best-effort tag-load cap; only the provider can cap its
  // internally generated impressions after a tag has loaded.
  if (!config?.enabled || !config.src) return;
  if (!config.eligiblePages.includes(page) || EXCLUDED_PAGES.has(page)) return;

  const storageKey = "vivid:popunder:last-script-load";
  try {
    const lastLoaded = Number(localStorage.getItem(storageKey) || 0);
    if (Number.isFinite(lastLoaded) && lastLoaded > 0 &&
        Date.now() - lastLoaded < config.maxScriptLoadsPerVisitorMs) return;
    // Record before insertion so reloads cannot repeatedly request the tag.
    localStorage.setItem(storageKey, String(Date.now()));
  } catch {
    // Fail closed when storage is unavailable; do not load an uncapped popunder.
    return;
  }

  const script = document.createElement("script");
  script.async = true;
  script.dataset.cfasync = "false";
  script.dataset.vividPopunder = "true";
  script.src = config.src;
  document.head.append(script);
}

async function isKidsProfileSession() {
  try {
    const { auth } = await import("./firebase.js");
    // Wait until Firebase has restored the persisted session before deciding
    // whether advertising is eligible. Loading an ad while auth is unresolved
    // can leak a paid placement into a Kids session.
    if (typeof auth.authStateReady === "function") await auth.authStateReady();
    const user = auth.currentUser;
    if (!user || user.isAnonymous) return false;
    const token = await user.getIdTokenResult();
    return token.claims?.isKids === true;
  } catch (error) {
    // Do not turn an auth/token transport failure into a site-wide ad ban.
    // The profile gate is the authority for Kids eligibility; it sets this
    // marker before allowing a Kids experience to render. Only an explicit
    // Kids signal suppresses advertising here. Adult/owner sessions retain
    // the normal placements when an optional token refresh is unavailable.
    console.warn("Vivid advertising could not refresh profile claims; using the verified app-shell Kids marker.", error);
    return window.vividKidsMode === true ||
      document.documentElement?.dataset?.vividKids === "true" ||
      document.body?.dataset?.vividKids === "true";
  }
}

async function initVividAdvertising() {
  const page = currentPage();
  if (EXCLUDED_PAGES.has(page)) return;
  // Never initialize an ad provider while the active profile mode is unknown.
  // Kids sessions stay ad-free even if Firebase token refresh is temporarily slow.
  if (page !== "landing" && window.vividProfileGateReady !== true) {
    await new Promise(resolve => {
      if (window.vividProfileGateReady === true) return resolve();
      window.addEventListener("vivid:profile-gate-ready", resolve, { once: true });
    });
  }
  if (window.vividKidsMode === true || await isKidsProfileSession()) {
    window.vividKidsMode = true;
    document.documentElement.dataset.vividKids = "true";
    document.body?.setAttribute("data-vivid-kids", "true");
    // Remove any provider nodes left by a previous document/session script.
    document.querySelectorAll(
      '[data-vivid-ad-slot], [data-vivid-social-bar], [data-vivid-popunder], ' +
      'script[src*="bancadeltempoidea.org"], script[src*="watchful-beyond.com"], script[src*="ptekuwiny.pro"], script[src*="hilltopads-vivid-cinema-sponsored.js"]'
    ).forEach(node => node.remove());
    return;
  }
  createNativePlacements();
  createSponsoredDisplayPlacement(page);
  loadPopunder(page);
  loadSocialBar();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => { void initVividAdvertising(); }, { once: true });
} else {
  void initVividAdvertising();
}

export { AD_CONFIG, initVividAdvertising };
