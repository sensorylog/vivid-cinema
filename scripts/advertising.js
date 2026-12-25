const AD_CONFIG = Object.freeze({
  enabled: true,
  nativeBanner: true,
  socialBar: false, // Disabled to keep the browsing experience free of persistent overlays.
  // Native and editorial display placements share one eight-request session cap.
  maxStandardAdRequestsPerSession: 8,
  maxNativePlacementsPerPage: 2,
  socialBarSrc: "https://bancadeltempoidea.org/14/51cedddacdb3782114144ec932519319",
  nativeBannerUnits: Object.freeze({
    primary: Object.freeze({
      enabled: true,
      src: "https://bancadeltempoidea.org/21/ccca2189b46a42d139aaf46fcf6e4ca9",
      containerId: "container-ccca2189b46a42d139aaf46fcf6e4ca9"
    }),
    // Activate only after a separate Native Banner zone is created in Adsterra.
    // This unit is reused only on separate page documents; never create two instances in one document.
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
  // Reuse Vivid's existing Adsterra native-banner zone in the four editorial slots.
  // Each document has one sponsored slot, so the same provider container ID is unique per page.
  src: AD_CONFIG.nativeBannerUnits.primary.src,
  containerId: AD_CONFIG.nativeBannerUnits.primary.containerId,
  maxLoadsPerSession: 4,
  placements: Object.freeze({
    landing: Object.freeze({ selector: ".landing-footer", position: "before" }),
    news: Object.freeze({ selector: "#news-feed", position: "after" }),
    person: Object.freeze({ selector: ".vivid-footer", position: "before" }),
    title: Object.freeze({ selector: ".vivid-footer", position: "before" })
  })
});

const ADSENSE_CONFIG = Object.freeze({
  // AdSense is staged, not active: the published privacy/cookie disclosures and
  // CSP intentionally keep it off. Leaving this true suppresses Adsterra slots
  // even when AdSense cannot load, making eligible pages appear to have no ads.
  enabled: false,
  publisherId: "ca-pub-6559393992371691",
  slotId: "9430062600",
  maxLoadsPerSession: 3,
  placements: Object.freeze({
    // One restrained responsive unit on high-intent browsing surfaces only.
    // Each unit waits for real content; playback, account and payment flows stay excluded.
    home: Object.freeze({
      selector: "#top-10",
      position: "after",
      itemSelector: "#top-10-rail > *",
      minimumItems: 8
    }),
    discover: Object.freeze({
      selector: "#discovery-grid",
      position: "after",
      itemSelector: ".vivid-discovery-card",
      minimumItems: 12
    }),
    collection: Object.freeze({
      selector: "#collection-grid",
      position: "after",
      itemSelector: ".vivid-discovery-card",
      minimumItems: 12
    }),
    "for-you": Object.freeze({
      selector: "#recommendation-grid",
      position: "after",
      itemSelector: ".vivid-for-you-card",
      minimumItems: 6
    }),
    anime: Object.freeze({
      selector: "#vap-catalogue-grid",
      position: "after",
      itemSelector: ".vap-identity-card",
      minimumItems: 12
    }),
    news: Object.freeze({
      selector: "#vivid-editorial-feed",
      position: "after",
      itemSelector: ".vivid-editorial-card",
      minimumItems: 6
    })
  })
});

let adsenseScriptPromise = null;

const EXCLUDED_PAGES = new Set([
  "watch", "watch-room", "watch-rooms", "live", "login", "auth", "signup",
  "verify-email", "forgot-password", "account", "offline"
]);

// Popunder support is retained behind a disabled configuration switch only;
// it must not be re-enabled without a separate UX and privacy review.
const POPUNDER_CONFIG = Object.freeze({
  enabled: false, // Disabled: avoid surprise redirects and protect the cinema experience.
  src: "https://aarems.org/1/afc16a6f6fd987b460882c312398d244",
  storageKey: "vivid:adsterra-popunder:loads",
  minimumIntervalMs: 24 * 60 * 60 * 1000,
  windowMs: 7 * 24 * 60 * 60 * 1000,
  maxLoadsPerWindow: 3
});

function currentPage() {
  return document.body?.dataset.vividPage ||
    location.pathname.split("/").pop()?.replace(/\.html$/i, "") || "home";
}

function hasAdvertisingPrivacyOptOut() {
  return navigator.globalPrivacyControl === true ||
    navigator.doNotTrack === "1" ||
    window.doNotTrack === "1";
}

function wasStandardAdRequested(page, placementKey) {
  try {
    const requestKey = `vivid:standard-ad-requested:${page}:${placementKey}`;
    const legacyKey = placementKey === "sponsored-display"
      ? `vivid:sponsored-display:loaded:${page}`
      : `vivid:native-ad-requested:${page}:${placementKey}`;
    return sessionStorage.getItem(requestKey) === "true" || sessionStorage.getItem(legacyKey) === "true";
  } catch {
    return true;
  }
}

// Native and editorial display units share one session budget. If browser
// storage is unavailable or malformed, fail closed rather than bypassing it.
function reserveStandardAdRequest(page, placementKey, { typeCountKey = "", maxTypeRequests = Infinity } = {}) {
  try {
    const totalKey = "vivid:standard-ad-requests";
    const savedTotal = sessionStorage.getItem(totalKey);
    const total = savedTotal === null
      ? Number(sessionStorage.getItem("vivid:native-ad-requests") || 0) +
        Number(sessionStorage.getItem("vivid:sponsored-display:session-count") || 0)
      : Number(savedTotal);
    if (!Number.isFinite(total) || total < 0 || total >= AD_CONFIG.maxStandardAdRequestsPerSession) return false;

    const requestKey = `vivid:standard-ad-requested:${page}:${placementKey}`;
    const legacyKey = placementKey === "sponsored-display"
      ? `vivid:sponsored-display:loaded:${page}`
      : `vivid:native-ad-requested:${page}:${placementKey}`;
    if (sessionStorage.getItem(requestKey) === "true" || sessionStorage.getItem(legacyKey) === "true") return false;

    let typeCount = 0;
    if (typeCountKey) {
      typeCount = Number(sessionStorage.getItem(typeCountKey) || 0);
      if (!Number.isFinite(typeCount) || typeCount < 0 || typeCount >= maxTypeRequests) return false;
    }

    sessionStorage.setItem(requestKey, "true");
    sessionStorage.setItem(totalKey, String(total + 1));
    if (typeCountKey) sessionStorage.setItem(typeCountKey, String(typeCount + 1));
    return true;
  } catch {
    return false;
  }
}

function createNativePlacement(page, placement, index) {
  const unit = AD_CONFIG.nativeBannerUnits[placement.unit];
  if (!unit?.enabled || !unit.src || !unit.containerId) return;
  if (index >= AD_CONFIG.maxNativePlacementsPerPage) return;
  if (wasStandardAdRequested(page, placement.key)) return;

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
    const surface = slot.querySelector(".vivid-ad-slot__surface");
    if (!surface) {
      slot.remove();
      return;
    }
    if (!reserveStandardAdRequest(page, placement.key)) {
      slot.remove();
      return;
    }
    slot.dataset.adRequested = "true";

    const container = document.createElement("div");
    container.id = unit.containerId;
    container.className = "vivid-native-ad-container";
    surface.replaceChildren(container);

    const script = document.createElement("script");
    script.async = true;
    script.settings = {};
    script.setAttribute("fetchpriority", "low");
    script.referrerPolicy = "no-referrer-when-downgrade";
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
  if (!AD_CONFIG.enabled || !AD_CONFIG.nativeBanner || !placements || EXCLUDED_PAGES.has(page) ||
      window.vividAdsenseEnabledForPage === true) return;
  placements.forEach((placement, index) => createNativePlacement(page, placement, index));
}


function createSponsoredDisplayPlacement(page) {
  const config = SPONSORED_DISPLAY;
  const placement = config.placements[page];
  if (!config.enabled || !placement || EXCLUDED_PAGES.has(page)) return;
  if (window.vividAdsenseEnabledForPage === true) return;
  if (hasAdvertisingPrivacyOptOut()) return;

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
    const surface = slot.querySelector(".vivid-sponsored-display-slot__surface");
    if (!surface || document.getElementById(config.containerId)) {
      slot.remove();
      return;
    }
    if (wasStandardAdRequested(page, "sponsored-display") ||
        !reserveStandardAdRequest(page, "sponsored-display", {
          typeCountKey: countKey,
          maxTypeRequests: config.maxLoadsPerSession
        })) {
      slot.remove();
      return;
    }
    try {
      sessionStorage.setItem(pageKey, "true");
    } catch {
      slot.remove();
      return;
    }

    slot.dataset.adRequested = "true";
    const container = document.createElement("div");
    container.id = config.containerId;
    container.className = "vivid-native-ad-container";

    const script = document.createElement("script");
    script.async = true;
    script.settings = {};
    script.setAttribute("fetchpriority", "low");
    script.dataset.cfasync = "false";
    script.referrerPolicy = "no-referrer-when-downgrade";
    script.src = config.src;
    script.onerror = () => slot.remove();
    script.onload = () => {
      slot.dataset.adState = "loaded";
      slot.classList.add("is-loaded");
    };
    surface.replaceChildren(container, script);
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

function loadPopunderAfterEligibleClick() {
  const page = currentPage();
  if (!AD_CONFIG.enabled || !POPUNDER_CONFIG.enabled || EXCLUDED_PAGES.has(page) ||
      !PAGE_PLACEMENTS[page] || hasAdvertisingPrivacyOptOut()) return;
  if (document.querySelector('script[data-vivid-popunder="true"]')) return;

  const onEligibleClick = event => {
    if (!event.isTrusted || hasAdvertisingPrivacyOptOut() ||
        window.vividKidsMode === true || document.documentElement?.dataset?.vividKids === "true") return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest(
      'a, button, input, select, textarea, label, summary, video, audio, iframe, ' +
      '[role="button"], [role="link"], [contenteditable="true"], [data-no-popunder]'
    )) return;

    let history = [];
    const now = Date.now();
    try {
      const stored = JSON.parse(localStorage.getItem(POPUNDER_CONFIG.storageKey) || "[]");
      if (!Array.isArray(stored) || stored.some(value => !Number.isFinite(value))) return;
      history = stored.filter(value => now - value >= 0 && now - value < POPUNDER_CONFIG.windowMs);
      if (history.length >= POPUNDER_CONFIG.maxLoadsPerWindow) return;
      if (history.length && now - Math.max(...history) < POPUNDER_CONFIG.minimumIntervalMs) return;
      // Persist before requesting the provider so rapid clicks/navigation cannot
      // cause duplicate loads. If storage is blocked, fail closed.
      history.push(now);
      localStorage.setItem(POPUNDER_CONFIG.storageKey, JSON.stringify(history));
    } catch {
      return;
    }

    document.removeEventListener("click", onEligibleClick, true);
    const script = document.createElement("script");
    script.async = true;
    script.dataset.cfasync = "false";
    script.dataset.vividPopunder = "true";
    script.referrerPolicy = "strict-origin-when-cross-origin";
    script.src = POPUNDER_CONFIG.src;
    script.onerror = () => {
      script.dataset.adState = "unavailable";
    };
    script.onload = () => {
      script.dataset.adState = "loaded";
    };
    document.body.append(script);
  };

  document.addEventListener("click", onEligibleClick, true);
}

function isEligibleAdsenseWebContext() {
  const hostname = String(location.hostname || "").toLowerCase();
  const isApprovedWebsiteHost = hostname === "vivid-cinema.pages.dev";
  const isEmbeddedSoftware = /Electron|Capacitor/i.test(navigator.userAgent || "") ||
    Boolean(window.electronAPI) ||
    Boolean(window.Capacitor?.isNativePlatform?.());
  const isStandalone = navigator.standalone === true ||
    Boolean(window.matchMedia?.("(display-mode: standalone)")?.matches);
  return location.protocol === "https:" && isApprovedWebsiteHost &&
    !isEmbeddedSoftware && !isStandalone;
}

function createAdsensePlacement(page) {
  const config = ADSENSE_CONFIG;
  const placement = config.placements[page];
  if (!config.enabled || !placement || EXCLUDED_PAGES.has(page) ||
      hasAdvertisingPrivacyOptOut() || !isEligibleAdsenseWebContext()) return;

  const anchor = document.querySelector(placement.selector);
  if (!anchor) return;
  const slotId = "vivid-adsense-slot-" + page;
  if (document.getElementById(slotId)) return;

  const mount = () => {
    if (!anchor.isConnected || document.getElementById(slotId)) return true;
    const minimumItems = Number(placement.minimumItems || 0);
    if (minimumItems && anchor.querySelectorAll(placement.itemSelector || "*").length < minimumItems) return false;

    const countKey = "vivid:adsense:session-count";
    const pageKey = "vivid:adsense:loaded:" + page;
    let count = 0;
    try {
      count = Number(sessionStorage.getItem(countKey) || 0);
      if (!Number.isFinite(count) || count < 0 || count >= config.maxLoadsPerSession || sessionStorage.getItem(pageKey) === "true") return true;
    } catch { return true; }

    const slot = document.createElement("aside");
    slot.id = slotId;
    slot.className = "vivid-ad-slot vivid-adsense-slot";
    slot.setAttribute("aria-label", "Sponsored links");
    slot.dataset.vividAdSlot = "adsense";
    slot.innerHTML = '<div class="vivid-ad-slot__label">Sponsored links</div><div class="vivid-ad-slot__surface vivid-adsense-slot__surface"></div>';
    if (placement.position === "after-parent") anchor.parentElement?.after(slot);
    else if (placement.position === "after") anchor.after(slot);
    else return true;
    if (!slot.isConnected) return true;

    const load = () => {
      if (!slot.isConnected || slot.dataset.adRequested === "true") return;
      const trustedScript = document.querySelector("script[nonce]");
      const nonce = trustedScript?.nonce || trustedScript?.getAttribute("nonce") || "";
      const surface = slot.querySelector(".vivid-adsense-slot__surface");
      if (!nonce || !surface || !reserveStandardAdRequest(page, "adsense-primary")) { slot.remove(); return; }
      try {
        sessionStorage.setItem(pageKey, "true");
        sessionStorage.setItem(countKey, String(count + 1));
      } catch { slot.remove(); return; }

      slot.dataset.adRequested = "true";
      if (!adsenseScriptPromise) {
        adsenseScriptPromise = new Promise((resolve, reject) => {
          const existing = document.querySelector('script[data-vivid-adsense-loader="true"]');
          if (existing) {
            if (existing.dataset.adState === "loaded") resolve();
            else { existing.addEventListener("load", resolve, { once: true }); existing.addEventListener("error", reject, { once: true }); }
            return;
          }
          const script = document.createElement("script");
          script.async = true;
          script.crossOrigin = "anonymous";
          script.nonce = nonce;
          script.dataset.vividAdsenseLoader = "true";
          script.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + config.publisherId;
          script.onload = () => { script.dataset.adState = "loaded"; resolve(); };
          script.onerror = () => { script.dataset.adState = "unavailable"; reject(new Error("AdSense loader failed")); };
          document.head.append(script);
        });
      }

      const unit = document.createElement("ins");
      unit.className = "adsbygoogle";
      unit.style.display = "block";
      unit.setAttribute("data-ad-client", config.publisherId);
      unit.setAttribute("data-ad-slot", config.slotId);
      unit.setAttribute("data-ad-format", "auto");
      unit.setAttribute("data-full-width-responsive", "true");
      surface.append(unit);
      adsenseScriptPromise.then(() => {
        if (!slot.isConnected || unit.dataset.adsenseRequested === "true") return;
        unit.dataset.adsenseRequested = "true";
        (window.adsbygoogle = window.adsbygoogle || []).push({});
        slot.dataset.adState = "requested";
      }).catch(() => slot.remove());
    };

    if ("IntersectionObserver" in window) {
      const observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); load(); }
      }, { rootMargin: "420px 0px", threshold: 0.01 });
      observer.observe(slot);
    } else { window.setTimeout(load, 1800); }
    return true;
  };

  if (mount()) return;
  if ("MutationObserver" in window) {
    const observer = new MutationObserver(() => { if (mount()) observer.disconnect(); });
    observer.observe(anchor, { childList: true, subtree: true });
    window.setTimeout(() => observer.disconnect(), 20000);
  } else { window.setTimeout(mount, 1800); }
}
function createAdsensePlacements(page) {
  if (!ADSENSE_CONFIG.enabled || !isEligibleAdsenseWebContext()) return;
  createAdsensePlacement(page);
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
  window.vividAdsenseEnabledForPage = ADSENSE_CONFIG.enabled && Boolean(ADSENSE_CONFIG.placements[page]) &&
    isEligibleAdsenseWebContext() && !hasAdvertisingPrivacyOptOut();
  if (EXCLUDED_PAGES.has(page) || hasAdvertisingPrivacyOptOut()) return;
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
      'script[src*="bancadeltempoidea.org"], script[src*="watchful-beyond.com"], script[src*="ptekuwiny.pro"], script[src*="hilltopads-vivid-cinema-sponsored.js"], script[src*="prizefamily.com"]'
    ).forEach(node => node.remove());
    return;
  }
  createNativePlacements();
  createAdsensePlacements(page);
  if (page === "title") {
    // Wait for title metadata so explicit-adult titles do not receive both
    // the standard editorial banner and the separately gated adult creative.
    window.addEventListener("vivid:title-ready", event => {
      if (event.detail?.title?.adult === true) return;
      createSponsoredDisplayPlacement(page);
    }, { once: true });
  } else {
    createSponsoredDisplayPlacement(page);
  }
  loadSocialBar();
  loadPopunderAfterEligibleClick();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => { void initVividAdvertising(); }, { once: true });
} else {
  void initVividAdvertising();
}

export { AD_CONFIG, POPUNDER_CONFIG, initVividAdvertising };
