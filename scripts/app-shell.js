// Temporary product switch. Keep Kids Mode implementation and server policy intact while redirecting old Kids sessions to profile selection.
const KIDS_MODE_ENABLED = false;
import { VIVID_CONFIG } from "./config.js";
import { clearActiveProfileId, getActiveProfileId, setActiveProfileId, listProfileSummaries, validateProfileSession, restoreProfileSession, clearStoredProfileSession } from "./profiles.js";
import { applyPerformanceProfile } from "./performance-profile.js";
import { resolveAndroidBackAction } from "./android-navigation.js";
import "./movie-quick-actions.js";

// The installer-download page belongs to the public website only.
(() => {
  const nativeAndroid = /VividCinemaAndroid/i.test(navigator.userAgent);
  const nativeWindows = window.vividDownloads?.available === true;
  if (!nativeAndroid && !nativeWindows) return;
  const hideInstallerLinks = () => document.querySelectorAll("[data-app-download-link]").forEach(link => link.remove());
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hideInstallerLinks, { once: true });
  else hideInstallerLinks();
})();

// Apply the same hardware-aware visual profile in browsers and Electron.
// Electron preload may already have applied it; the helper is idempotent.
applyPerformanceProfile();

// Phase 5 diagnostics are completely opt-in and remain local to this browser session.
if (new URLSearchParams(location.search).get("vividPerf") === "1") {
  void import("./performance-diagnostics.js").catch(() => {});
}

const MOBILE_BREAKPOINT = 768;
let initialized = false;
let profileActivityBound = false;
let profileActivityUid = "";
let profileActivityProfileId = "";
let profileActivityPingAt = 0;

const NAV_STACK_KEY = "vivid:navigation-stack:v1";
window.vividProfileGateReady = false;
document.documentElement.dataset.vividProfileGate = "pending";

function finishVividProfileGate() {
  document.documentElement.dataset.vividProfileGate = "ready";
  window.vividProfileGateReady = true;
  document.getElementById("vivid-auth-bootstrap-recovery")?.remove();
  window.dispatchEvent(new CustomEvent("vivid:profile-gate-ready"));
  if (window.vividKidsMode !== true) loadAdultHomeExperience();
}

function afterVividProfileGate(callback) {
  const run = () => { if (window.vividKidsMode !== true) callback(); };
  if (window.vividProfileGateReady === true) { run(); return; }
  window.addEventListener("vivid:profile-gate-ready", run, { once: true });
}

let adultHomeExperienceLoaded = false;
function loadAdultHomeExperience() {
  if (adultHomeExperienceLoaded || currentPage() !== "home" || window.vividKidsMode === true) return;
  adultHomeExperienceLoaded = true;
  void import("../script.js?v=home-adult-gate-3").catch(error => console.warn("Vivid home catalogue unavailable:", error));
  void import("./home-optional-resources.js").catch(error => console.warn("Vivid home enhancements unavailable:", error));
  for (const src of ["./scripts/vivid-social-invite.js", "./scripts/mascot-autoplay.js?v=2"]) {
    const script = document.createElement("script");
    script.src = src;
    script.defer = true;
    document.body.append(script);
  }
}

function currentRoute() {
  return location.pathname + location.search + location.hash;
}

function readNavigationStack() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(NAV_STACK_KEY) || "[]");
    return Array.isArray(saved) ? saved.filter(route => {
      if (typeof route !== "string") return false;
      try { return new URL(route, location.origin).origin === location.origin; }
      catch { return false; }
    }).slice(-40) : [];
  } catch { return []; }
}

function writeNavigationStack(stack) {
  try { sessionStorage.setItem(NAV_STACK_KEY, JSON.stringify(stack.slice(-40))); }
  catch {}
}

function pushNavigationRoute(route) {
  const stack = readNavigationStack();
  const previousIndex = stack.lastIndexOf(route);
  if (previousIndex >= 0) stack.splice(previousIndex + 1);
  else stack.push(route);
  writeNavigationStack(stack);
}

function recordCurrentRoute() {
  const route = currentRoute();
  const stack = readNavigationStack();
  if (stack.at(-1) === route) return;
  pushNavigationRoute(route);
}

function previousVividRoute() {
  const current = currentRoute();
  const stack = readNavigationStack();
  const currentIndex = stack.lastIndexOf(current);
  if (currentIndex > 0) return stack[currentIndex - 1];
  try {
    const referrer = document.referrer ? new URL(document.referrer, location.href) : null;
    if (referrer?.origin === location.origin) {
      const route = referrer.pathname + referrer.search + referrer.hash;
      if (route !== current) return route;
    }
  } catch {}
  return "";
}

function trackInternalNavigation(event) {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest?.("a[href]");
  if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download") ||
      link.hasAttribute("data-vivid-back") || link.hasAttribute("data-no-page-transition")) return;
  let destination;
  try { destination = new URL(link.href, location.href); } catch { return; }
  if (destination.origin !== location.origin || !["http:", "https:"].includes(destination.protocol)) return;
  const route = destination.pathname + destination.search + destination.hash;
  if (route === currentRoute()) return;
  // Trim duplicate/forward entries when a user revisits a page.
  pushNavigationRoute(route);
}

function navigateToPreviousVividPage(event) {
  const back = event.target.closest?.("[data-vivid-back]");
  if (!back || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const current = currentRoute();
  const stack = readNavigationStack();
  while (stack.length && stack.at(-1) === current) stack.pop();
  const previous = stack.at(-1) || previousVividRoute();
  if (!previous) return;
  event.preventDefault();
  writeNavigationStack(stack);
  let referrerRoute = "";
  try {
    const referrer = document.referrer ? new URL(document.referrer, location.href) : null;
    if (referrer?.origin === location.origin) referrerRoute = referrer.pathname + referrer.search + referrer.hash;
  } catch {}
  // Use the real history entry when it matches, preserving scroll and page state.
  if (history.length > 1 && referrerRoute === previous) history.back();
  else location.assign(new URL(previous, location.origin).href);
}


function setStandaloneExperience() {
  const standalone = window.matchMedia?.("(display-mode: standalone)")?.matches ||
    window.navigator.standalone === true;
  if (!standalone) return;

  document.documentElement.classList.add("vivid-standalone");
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
  if (!ios) return;

  document.documentElement.classList.add("vivid-ios-standalone");
  let statusBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (!statusBar) {
    statusBar = document.createElement("meta");
    statusBar.name = "apple-mobile-web-app-status-bar-style";
    document.head.appendChild(statusBar);
  }
  statusBar.content = "black-translucent";
}

function initStandaloneBackGesture() {
  const standalone = window.matchMedia?.("(display-mode: standalone)")?.matches ||
    window.navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
  if (!standalone || !ios || window.matchMedia?.("(pointer: coarse)")?.matches === false) return;

  let start = null;
  const ignored = target => target?.closest?.(
    "input, textarea, select, button, a, video, iframe, [contenteditable='true'], " +
    "[data-no-swipe-back], .vivid-rail, .vivid-player-frame, .vivid-player-dialog"
  );

  document.addEventListener("touchstart", event => {
    if (event.touches.length !== 1 || ignored(event.target)) {
      start = null;
      return;
    }
    const touch = event.touches[0];
    if (touch.clientX > 22 || touch.clientY < 54) {
      start = null;
      return;
    }
    const stack = readNavigationStack();
    if (stack.length < 2) {
      start = null;
      return;
    }
    start = { x: touch.clientX, y: touch.clientY, time: Date.now() };
  }, { passive: true });

  document.addEventListener("touchend", event => {
    if (!start || event.changedTouches.length !== 1) {
      start = null;
      return;
    }
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const elapsed = Date.now() - start.time;
    start = null;
    if (dx < 112 || Math.abs(dy) > 76 || elapsed > 700) return;
    const stack = readNavigationStack();
    const current = currentRoute();
    while (stack.length && stack.at(-1) === current) stack.pop();
    if (!stack.length) return;
    writeNavigationStack(stack);
    history.back();
  }, { passive: true });

  document.addEventListener("touchcancel", () => { start = null; }, { passive: true });
}

function setViewportState() {
  document.documentElement.dataset.viewport =
    window.innerWidth < MOBILE_BREAKPOINT ? "mobile" : "desktop";
}

function setConnectionState() {
  document.documentElement.dataset.network =
    navigator.onLine ? "online" : "offline";
}

function syncVividBranding() {
  const iconPath = "./icons/vivid-icon.svg";
  const appleTouchIconPath = "./icons/vivid-icon-180.png";
  const applyHeadIcon = (selector, rel, type = null) => {
    let link = document.querySelector(selector);
    if (!link) {
      link = document.createElement("link");
      link.rel = rel;
      document.head.appendChild(link);
    }
    link.href = iconPath;
    if (type) link.type = type;
  };

  applyHeadIcon('link[rel="icon"]', "icon", "image/svg+xml");
  let apple = document.querySelector('link[rel="apple-touch-icon"]');
  if (!apple) { apple = document.createElement("link"); apple.rel = "apple-touch-icon"; document.head.appendChild(apple); }
  apple.href = appleTouchIconPath;
  let manifest = document.querySelector('link[rel="manifest"]');
  if (!manifest) { manifest = document.createElement("link"); manifest.rel = "manifest"; document.head.appendChild(manifest); }
  manifest.href = "./manifest.json";

  document.querySelectorAll(".vivid-brand, .vivid-legal-brand, .logo").forEach(brand => {
    if (brand.dataset.vividBrandReady === "true") return;
    brand.dataset.vividBrandReady = "true";
    brand.classList.add("vivid-site-brand");
    brand.innerHTML = '<img class="vivid-brand-icon" src="./icons/vivid-icon.svg" alt="" aria-hidden="true" decoding="async"><span class="vivid-brand-wordmark">Vivid<span>Cinema</span></span>';
    brand.style.display = "inline-flex";
    brand.style.alignItems = "center";
    brand.style.gap = "9px";
  });
}

function currentPage() {
  return document.body?.dataset?.vividPage || document.documentElement.dataset.vividPage || "";
}

function isBrowsePage(page = currentPage()) {
  return ["discover", "collection", "anime"].includes(page);
}

function isCollectionType(type) {
  return currentPage() === "collection" && new URLSearchParams(location.search).get("collection") === type;
}

function africanStoriesNavLink(active = false) {
  return '<a class="vivid-african-stories-link" href="african-stories.html"' + (active ? ' aria-current="page"' : '') + '><i class="bi bi-globe2" aria-hidden="true"></i><span>African Stories</span><small class="vivid-nav-development">In Development</small></a>';
}

function navLink(href, icon, label, active = false) {
  return '<a href="' + href + '" title="' + label + '"' + (active ? ' aria-current="page"' : '') + '><i class="bi ' + icon + '" aria-hidden="true"></i><span>' + label + '</span></a>';
}

function navGroup(label, links) {
  return '<section class="vivid-nav-group"><span class="vivid-nav-section-label">' + label + '</span><div class="vivid-nav-group-links">' + links.join("") + '</div></section>';
}

function buildPrimaryLinks(page) {
  const discover = [
    navLink("home.html", "bi-house-fill", "Home", page === "home"),
    navLink("discover.html", "bi-compass", "Discover", page === "discover"),
    navLink("for-you.html", "bi-stars", "For You", page === "for-you"),
    navLink("home.html#trending", "bi-fire", "Trending", page === "home" && location.hash === "#trending"),
    navLink("collection.html?collection=movies", "bi-film", "Movies", (isCollectionType("movies") || page === "free-movies")),
    navLink("collection.html?collection=tv", "bi-tv", "Series", (isCollectionType("tv") || page === "tv-shows")),
    navLink("anime.html", "bi-stars", "Anime", page === "anime" || page.startsWith("anime-premium") || page === "anime-streaming"),
    navLink("live.html", "bi-broadcast-pin", "Live", page === "live"),
    navLink("news.html", "bi-newspaper", "News", page === "news"),
    africanStoriesNavLink(page === "african-stories")
  ];
  const personal = [
    navLink("library.html", "bi-bookmark-fill", "Library", page === "library"),
    ...(window.vividDownloads?.available ? [navLink("my-downloads.html", "bi-cloud-download", "Offline", page === "downloads-library")] : []),
    '<a id="auth-link" title="Account" href="account.html"' + (page === "account" ? ' aria-current="page"' : '') + '><i class="bi bi-person-circle" aria-hidden="true"></i><span>Account</span></a>'
  ];
  return navGroup("Explore", discover) + navGroup("Your space", personal);
}

function ensureSidebarNavigation() {
  let header = document.querySelector("header.vivid-sidebar-header, header.vivid-topbar, header.vivid-unified-header, header.vap-header, header.guide-header, header.downloads-header, header.nav.container");
  if (!header) {
    header = document.createElement("header");
    document.body.prepend(header);
  }
  let nav = header.querySelector(".vivid-nav, .vivid-unified-nav, nav");
  if (!nav) nav = document.createElement("nav");
  for (const child of [...header.children]) if (child !== nav) child.remove();
  if (!header.contains(nav)) header.appendChild(nav);
  header.classList.add("vivid-topbar", "vivid-sidebar-header");
  nav.classList.add("vivid-nav");
  nav.setAttribute("aria-label", "Primary navigation");
  return nav;
}

function buildSearchControl() {
  return '<a class="vivid-search-trigger vivid-shell-search-link" href="search.html" aria-label="Search Vivid Cinema" title="Search"><i class="bi bi-search" aria-hidden="true"></i><span>Search</span><kbd>⌘K</kbd></a>';
}

function syncDesktopNavigation() {
  const page = currentPage();
  const nav = ensureSidebarNavigation();

  const notification = nav.querySelector("#release-alert-button");
  const searchControl = nav.querySelector(".vivid-search-trigger, .vivid-nav-search");
  const languageControl = nav.querySelector(".vivid-language, [data-vivid-language], .vivid-language-selector");
  nav.innerHTML = "";
  nav.classList.add("vivid-v3-sidebar-nav", "vivid-nav");
  document.body.classList.add("vivid-sidebar-layout");

  const brandRow = document.createElement("div");
  brandRow.className = "vivid-nav-brand-row";
  const toggle = document.createElement("button");
  toggle.className = "vivid-sidebar-toggle";
  toggle.type = "button";
  toggle.setAttribute("data-vivid-sidebar-toggle", "");
  toggle.setAttribute("aria-controls", "vivid-primary-navigation");
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-label", "Expand navigation");
  toggle.innerHTML = '<i class="bi bi-layout-sidebar-inset" aria-hidden="true"></i>';
  brandRow.appendChild(toggle);

  const brand = document.createElement("a");
  brand.className = "vivid-brand";
  brand.href = "home.html";
  brand.innerHTML = '<img class="vivid-brand-icon" src="./icons/vivid-icon.svg" alt="" aria-hidden="true" decoding="async"><span class="vivid-brand-wordmark">Vivid<span>Cinema</span></span>';
  brandRow.appendChild(brand);
  nav.appendChild(brandRow);

  const links = document.createElement("div");
  links.className = "vivid-navlinks";
  links.id = "vivid-primary-navigation";
  links.setAttribute("aria-label", "Main destinations");
  links.innerHTML = buildPrimaryLinks(page);
  nav.appendChild(links);
  const tools = document.createElement("div");
  tools.className = "vivid-nav-tools";
  if (searchControl) tools.appendChild(searchControl);
  else {
    const search = document.createElement("a");
    search.className = "vivid-search-trigger vivid-shell-search-link";
    search.href = "search.html";
    search.setAttribute("aria-label", "Search Vivid Cinema");
    search.title = "Search";
    search.innerHTML = '<i class="bi bi-search" aria-hidden="true"></i><span>Search</span>';
    tools.appendChild(search);
  }

  if (notification) tools.appendChild(notification);
  else {
    const alerts = document.createElement("a");
    alerts.className = "vivid-notification-button vivid-shell-notification-link";
    alerts.href = "home.html#release-alert-popover";
    alerts.setAttribute("aria-label", "Open Vivid notifications");
    alerts.title = "Notifications";
    alerts.innerHTML = '<i class="bi bi-bell" aria-hidden="true"></i>';
    tools.appendChild(alerts);
  }
  nav.appendChild(tools);

  const language = document.createElement("div");
  language.className = "vivid-nav-language-slot";
  if (languageControl) language.appendChild(languageControl);
  nav.appendChild(language);

  const trigger = document.createElement("button");
  trigger.className = "vivid-navigation-trigger";
  trigger.type = "button";
  trigger.setAttribute("aria-controls", "vivid-primary-navigation");
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-label", "Open navigation");
  trigger.title = "Open navigation";
  trigger.innerHTML = '<i class="bi bi-list" aria-hidden="true"></i>';

  const backdrop = document.createElement("button");
  backdrop.className = "vivid-navigation-backdrop";
  backdrop.type = "button";
  backdrop.setAttribute("aria-label", "Close navigation");
  backdrop.tabIndex = -1;

  document.querySelectorAll(".vivid-navigation-trigger, .vivid-navigation-backdrop").forEach(item => item.remove());
  document.body.append(backdrop, trigger);

  // iOS/iPadOS Safari can continue scrolling the document behind an
  // overflow-hidden overlay. Freeze the body at its current position while
  // the drawer is open, then restore the exact inline styles and scroll offset.
  let pageScrollLock = null;
  const lockPageScroll = () => {
    if (pageScrollLock) return;
    const bodyStyle = document.body.style;
    const htmlStyle = document.documentElement.style;
    const properties = ["position", "top", "left", "right", "width", "overflow"];
    pageScrollLock = {
      x: window.scrollX,
      y: window.scrollY,
      htmlOverflow: htmlStyle.getPropertyValue("overflow"),
      htmlOverflowPriority: htmlStyle.getPropertyPriority("overflow"),
      body: Object.fromEntries(properties.map(property => [
        property,
        [bodyStyle.getPropertyValue(property), bodyStyle.getPropertyPriority(property)]
      ]))
    };
    htmlStyle.setProperty("overflow", "hidden");
    bodyStyle.setProperty("position", "fixed");
    bodyStyle.setProperty("top", `-${pageScrollLock.y}px`);
    bodyStyle.setProperty("left", "0");
    bodyStyle.setProperty("right", "0");
    bodyStyle.setProperty("width", "100%");
    bodyStyle.setProperty("overflow", "hidden");
  };
  const unlockPageScroll = () => {
    if (!pageScrollLock) return;
    const saved = pageScrollLock;
    pageScrollLock = null;
    const restoreProperty = (style, property, value, priority) => {
      if (value) style.setProperty(property, value, priority);
      else style.removeProperty(property);
    };
    for (const [property, [value, priority]] of Object.entries(saved.body)) {
      restoreProperty(document.body.style, property, value, priority);
    }
    restoreProperty(document.documentElement.style, "overflow", saved.htmlOverflow, saved.htmlOverflowPriority);
    window.scrollTo(saved.x, saved.y);
  };

  const setExpanded = (expanded, restoreFocus = false) => {
    if (expanded) lockPageScroll();
    document.body.classList.toggle("vivid-sidebar-open", expanded);
    document.body.classList.toggle("vivid-sidebar-expanded", expanded);
    if (!expanded) unlockPageScroll();
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.setAttribute("aria-label", expanded ? "Close navigation" : "Open navigation");
    trigger.setAttribute("aria-expanded", String(expanded));
    trigger.setAttribute("aria-label", expanded ? "Close navigation" : "Open navigation");
    trigger.title = expanded ? "Close navigation" : "Open navigation";
    if (expanded) links.querySelector("a")?.focus({ preventScroll: true });
    else if (restoreFocus) trigger.focus({ preventScroll: true });
  };
  trigger.addEventListener("click", () => setExpanded(true));
  toggle.addEventListener("click", () => setExpanded(false, true));
  backdrop.addEventListener("click", () => setExpanded(false, true));

  // Capture wheel/trackpad input across the entire open panel, including its
  // brand row, empty padding, links, search/tools and language controls.
  // The header itself is the only scrollport; never hand this gesture to body.
  header.addEventListener("wheel", event => {
    if (!document.body.classList.contains("vivid-sidebar-open") || !event.deltaY) return;
    const maxScroll = header.scrollHeight - header.clientHeight;
    if (maxScroll <= 0) return;
    event.preventDefault();
    header.scrollTop = Math.max(0, Math.min(maxScroll, header.scrollTop + event.deltaY));
  }, { passive: false });
  links.addEventListener("click", event => {
    if (event.target.closest("a[href]")) setExpanded(false);
  });
  document.addEventListener("keydown", event => {
    if (!document.body.classList.contains("vivid-sidebar-open")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setExpanded(false, true);
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...nav.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')]
      .filter(element => !element.hidden);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const activeIsOutside = !nav.contains(document.activeElement);
    if ((event.shiftKey && (document.activeElement === first || activeIsOutside)) ||
        (!event.shiftKey && (document.activeElement === last || activeIsOutside))) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus({ preventScroll: true });
    }
  });

  const desktopDrawerQuery = window.matchMedia("(min-width: 641px)");
  desktopDrawerQuery.addEventListener?.("change", event => {
    if (!event.matches && document.body.classList.contains("vivid-sidebar-open")) setExpanded(false);
  });

  nav.classList.remove("vivid-v2-nav");
}

function syncMoreNavigation(nav, page) {
  const menu = document.createElement("div");
  menu.className = "vivid-native-more-menu";
  menu.id = "vivid-more-menu";
  menu.hidden = true;
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "All Vivid destinations");
  menu.tabIndex = -1;
  menu.innerHTML = [
    navLink("home.html", "bi-house-fill", "Home", page === "home"),
    navLink("discover.html", "bi-compass", "Discover", page === "discover"),
    navLink("for-you.html", "bi-stars", "For You", page === "for-you"),
    navLink("home.html#trending", "bi-fire", "Trending", page === "home" && location.hash === "#trending"),
    navLink("collection.html?collection=movies", "bi-film", "Movies", (isCollectionType("movies") || page === "free-movies")),
    navLink("collection.html?collection=tv", "bi-tv", "Series", (isCollectionType("tv") || page === "tv-shows")),
    navLink("anime.html", "bi-stars", "Anime", page === "anime" || page.startsWith("anime-premium") || page === "anime-streaming"),
    navLink("live.html", "bi-broadcast-pin", "Live", page === "live"),
    ...(window.vividDownloads?.available ? [navLink("my-downloads.html", "bi-cloud-download", "Offline", page === "downloads-library")] : []),
    navLink("library.html", "bi-bookmark-fill", "Library", page === "library"),
    navLink("news.html", "bi-newspaper", "News", page === "news"),
    africanStoriesNavLink(page === "african-stories"),
    navLink("search.html", "bi-search", "Search", page === "search"),
    navLink("account.html", "bi-person-circle", "Account", page === "account")
  ].join("");
  menu.querySelectorAll("a").forEach(link => {
    link.setAttribute("role", "menuitem");
    link.tabIndex = 0;
  });

  const more = nav.querySelector("[data-vivid-more-navigation]");
  if (!more) return;
  const morePages = ["discover", "for-you", "anime", "live", "anime-premium", "library", "downloads-library", "african-stories", "account", "news", "search"];
  more.setAttribute("aria-expanded", "false");
  more.setAttribute("aria-haspopup", "menu");
  more.setAttribute("aria-label", "More destinations");
  more.setAttribute("aria-controls", menu.id);
  more.classList.toggle("is-active", morePages.includes(page));
  if (morePages.includes(page)) more.setAttribute("aria-current", "page");
  else more.removeAttribute("aria-current");

  const closeMenu = (restoreFocus = false) => {
    menu.hidden = true;
    more.setAttribute("aria-expanded", "false");
    if (restoreFocus) more.focus({ preventScroll: true });
  };
  more.addEventListener("click", () => {
    const opening = more.getAttribute("aria-expanded") !== "true";
    more.setAttribute("aria-expanded", String(opening));
    menu.hidden = !opening;
  });
  more.addEventListener("keydown", event => {
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    menu.hidden = false;
    more.setAttribute("aria-expanded", "true");
    menu.querySelector("a")?.focus({ preventScroll: true });
  });
  nav.addEventListener("click", event => {
    if (!event.target.closest("[data-vivid-more-navigation]")) closeMenu();
  });
  menu.addEventListener("click", event => {
    if (event.target.closest("a")) closeMenu();
  });
  menu.addEventListener("keydown", event => {
    const items = [...menu.querySelectorAll('a[role="menuitem"]')];
    const current = items.indexOf(document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
      return;
    }
    let next = -1;
    if (event.key === "ArrowDown") next = (current + 1) % items.length;
    else if (event.key === "ArrowUp") next = (current - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    if (next < 0 || !items.length) return;
    event.preventDefault();
    items[next].focus({ preventScroll: true });
  });
  document.addEventListener("click", event => {
    if (nav.contains(event.target) || menu.contains(event.target)) return;
    closeMenu();
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || menu.hidden) return;
    closeMenu(true);
  });
  document.body.appendChild(menu);
}

function syncMobileNavigation() {
  const page = currentPage();
  let nav = document.querySelector(".vivid-mobile-nav");
  if (!nav) {
    nav = document.createElement("nav");
    nav.className = "vivid-mobile-nav";
    nav.setAttribute("aria-label", "Mobile navigation");
    document.body.appendChild(nav);
  }

  nav.innerHTML = [
    navLink("home.html", "bi-house-fill", "Home", page === "home"),
    navLink("collection.html?collection=movies", "bi-film", "Movies", (isCollectionType("movies") || page === "free-movies")),
    navLink("collection.html?collection=tv", "bi-tv", "Series", (isCollectionType("tv") || page === "tv-shows")),
    navLink("anime.html", "bi-stars", "Anime", page === "anime" || page.startsWith("anime-premium") || page === "anime-streaming"),
    '<button type="button" data-vivid-more-navigation aria-label="More destinations"><i class="bi bi-three-dots" aria-hidden="true"></i><span>More</span></button>'
  ].join("");
  syncMoreNavigation(nav, page);
  nav.classList.add("vivid-v2-mobile-nav");
}

function syncKidsNavigation() {
  document.body.classList.remove("vivid-sidebar-layout", "vivid-sidebar-expanded", "vivid-sidebar-open");
  document.querySelectorAll(".vivid-navigation-trigger, .vivid-navigation-backdrop").forEach(item => item.remove());
  const page = currentPage();
  if (!document.querySelector('link[data-vivid-kids-styles]')) {
    const style = document.createElement("link");
    style.rel = "stylesheet";
    style.href = "./styles/vivid-kids-mode.css?v=3";
    style.dataset.vividKidsStyles = "true";
    document.head.append(style);
  }
  const links = [
    navLink("home.html", "bi-house-fill", "Home", page === "home"),
    ...(window.vividKidsProfile?.searchEnabled === false ? [] : [navLink("search.html", "bi-search", "Find a story", page === "search")]),
    navLink("library.html", "bi-bookmark-fill", "My library", page === "library"),
    navLink("profiles.html", "bi-person-circle", "Switch profile", false)
  ].join("");
  const desktop = document.querySelector(".vivid-nav, .vivid-unified-nav");
  if (desktop) {
    desktop.replaceChildren();
    const brand = document.createElement("a");
    brand.className = "vivid-brand";
    brand.href = "home.html";
    brand.textContent = "Vivid Kids";
    desktop.append(brand);
    const menu = document.createElement("div");
    menu.className = "vivid-navlinks";
    menu.innerHTML = links;
    desktop.append(menu);
  }
  let mobile = document.querySelector(".vivid-mobile-nav");
  if (!mobile) {
    mobile = document.createElement("nav");
    mobile.className = "vivid-mobile-nav";
    mobile.setAttribute("aria-label", "Kids navigation");
    document.body.append(mobile);
  }
  mobile.innerHTML = links;
  mobile.classList.add("vivid-v2-mobile-nav", "vivid-kids-navigation");
  document.querySelectorAll(".vivid-native-more-menu").forEach(item => item.remove());
  document.querySelectorAll("#release-alert-button, .vivid-notification-button, [data-vivid-language], .vivid-language-selector").forEach(item => item.remove());
}

function syncNavigation() {
  if (currentPage() === "profiles") {
    document.querySelectorAll(".vivid-mobile-nav, .vivid-native-more-menu").forEach(item => item.remove());
    return;
  }
  if (window.vividKidsMode === true) {
    syncKidsNavigation();
    return;
  }
  syncDesktopNavigation();
  syncMobileNavigation();
}

const PROFILE_SESSION_UID_KEY = "vivid:profile-session-uid:v1";
const PROFILE_RETURN_TO_KEY = "vivid:profile-return-to:v1";
const PROFILE_GATE_REDIRECT_PREFIX = "vivid:profile-gate-redirected:v1:";
const profileGateRedirectedUids = new Set();

function clearProfileGateRedirect(uid) {
  if (!uid) return;
  profileGateRedirectedUids.delete(String(uid));
  try { sessionStorage.removeItem(PROFILE_GATE_REDIRECT_PREFIX + String(uid)); } catch {}
}

function clearAllProfileGateRedirects() {
  profileGateRedirectedUids.clear();
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(PROFILE_GATE_REDIRECT_PREFIX)) sessionStorage.removeItem(key);
    }
  } catch {}
}

function showProfileGateNotice() {
  window.dispatchEvent(new CustomEvent("vivid:profile-gate-blocked"));
  // The profile selector is the recovery destination itself. Never cover its
  // profile cards with the protected-page gate, even if a rewritten route or
  // stale auth callback makes the pathname check ambiguous.
  if (document.body?.classList.contains("profile-selector-page") ||
      document.body?.dataset?.vividPage === "profiles") {
    document.getElementById("vivid-profile-gate-notice")?.remove();
    return;
  }
  if (document.getElementById("vivid-profile-gate-notice")) return;
  const notice = document.createElement("div");
  notice.id = "vivid-profile-gate-notice";
  notice.setAttribute("role", "alert");
  Object.assign(notice.style, {
    position: "fixed", inset: "0", zIndex: "2147483001", display: "grid",
    placeItems: "center", padding: "24px", background: "rgba(5, 7, 12, .94)",
    color: "#fff", textAlign: "center", font: "600 16px/1.5 system-ui, sans-serif"
  });
  const panel = document.createElement("div");
  Object.assign(panel.style, { maxWidth: "420px", padding: "28px", borderRadius: "20px", background: "#151923", border: "1px solid rgba(255,255,255,.12)" });
  const heading = document.createElement("h2");
  heading.textContent = "Choose your Vivid profile";
  const message = document.createElement("p");
  message.textContent = "Your profile session is not active on this page. Choose a profile to continue.";
  const link = document.createElement("a");
  link.href = "profiles.html";
  link.textContent = "Open profile selector";
  Object.assign(link.style, { display: "inline-block", marginTop: "12px", padding: "12px 18px", borderRadius: "999px", background: "#fff", color: "#10131a", textDecoration: "none" });
  panel.append(heading, message, link);
  notice.append(panel);
  document.body.append(notice);
}

function showAuthBootstrapRecoveryNotice() {
  if (document.body?.classList.contains("profile-selector-page") ||
      document.body?.dataset?.vividPage === "profiles") return;
  if (document.getElementById("vivid-auth-bootstrap-recovery")) return;
  const notice = document.createElement("div");
  notice.id = "vivid-auth-bootstrap-recovery";
  notice.setAttribute("role", "alert");
  notice.setAttribute("aria-live", "assertive");
  Object.assign(notice.style, {
    position: "fixed", inset: "0", zIndex: "2147483002", display: "grid",
    placeItems: "center", padding: "24px", background: "rgba(5, 7, 12, .97)",
    color: "#fff", textAlign: "center", font: "600 16px/1.5 system-ui, sans-serif"
  });
  const panel = document.createElement("div");
  Object.assign(panel.style, {
    width: "min(100%, 420px)", padding: "28px", borderRadius: "20px",
    background: "#151923", border: "1px solid rgba(255,255,255,.12)"
  });
  const heading = document.createElement("h2");
  heading.textContent = "Vivid is taking longer than expected";
  const message = document.createElement("p");
  message.textContent = "We couldn't finish checking your sign-in. Your profile and viewing settings are still protected. Check your connection and try again.";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "Retry connection";
  Object.assign(retry.style, {
    marginTop: "12px", minHeight: "46px", padding: "0 20px", border: "0",
    borderRadius: "999px", background: "#fff", color: "#10131a",
    font: "700 14px system-ui, sans-serif", cursor: "pointer"
  });
  retry.addEventListener("click", () => {
    retry.disabled = true;
    retry.textContent = "Retrying…";
    notice.remove();
    syncAccountNavigation();
  }, { once: true });
  panel.append(heading, message, retry);
  notice.append(panel);
  document.body.append(notice);
}

function rememberProfileReturnRoute() {
  const routeSegment = location.pathname.split("/").filter(Boolean).pop() || "home.html";
  const page = routeSegment.toLowerCase().endsWith(".html") ? routeSegment.toLowerCase() : routeSegment.toLowerCase() + ".html";
  const isProfileSelector = document.body?.classList.contains("profile-selector-page") ||
    document.body?.dataset?.vividPage === "profiles" ||
    ["profiles", "profiles.html"].includes(page);
  if (isProfileSelector) {
    document.getElementById("vivid-profile-gate-notice")?.remove();
    return;
  }
  if (["auth.html", "login.html", "forgot-password.html", "auth-diagnostics.html", "verify-email.html"].includes(page)) return;
  try { sessionStorage.setItem(PROFILE_RETURN_TO_KEY, currentRoute()); } catch {}
}

function bindProfileActivity(user, profileId) {
  if (!user?.uid || (profileActivityBound && profileActivityUid === user.uid && profileActivityProfileId === profileId)) return;
  profileActivityBound = true;
  profileActivityUid = user.uid;
  profileActivityProfileId = profileId;
  profileActivityPingAt = Date.now();

  const ping = async () => {
    const currentUser = window.vividAuthUser;
    if (document.visibilityState === "hidden" || !currentUser?.uid || currentUser.uid !== user.uid) return;
    const now = Date.now();
    if (now - profileActivityPingAt < 5 * 60 * 1000) return;
    profileActivityPingAt = now;
    try {
      const tokenResult = await currentUser.getIdTokenResult();
      if (tokenResult.claims.profileId !== profileId || typeof tokenResult.claims.profileSessionId !== "string") return;
      if (!await validateProfileSession(currentUser, profileId)) {
        rememberProfileReturnRoute();
        window.location.replace("profiles.html");
      }
    } catch (error) {
      console.warn("Vivid could not refresh the active profile session:", error);
    }
  };
  const handler = () => { void ping(); };
  ["pointerdown", "keydown", "touchstart", "scroll"].forEach(eventName => {
    document.addEventListener(eventName, handler, { passive: true });
  });
  document.addEventListener("timeupdate", handler, true);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") handler();
  });
}

function withAppShellTimeout(promise, timeoutMs, message) {
  let timeoutId;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      timeoutId = window.setTimeout(() => reject(new Error(message)), timeoutMs);
    })
  ]).finally(() => window.clearTimeout(timeoutId));
}

const profileEnforcementInFlight = new Map();
async function enforceProfileSelection(user) {
  const uid=String(user?.uid||"");
  if(!uid)return;
  if(profileEnforcementInFlight.has(uid))return profileEnforcementInFlight.get(uid);
  document.documentElement.dataset.vividProfileGate = "pending";
  const task=enforceProfileSelectionNow(user).catch(error => {
    console.warn("Vivid could not complete profile verification:", error);
    document.documentElement.dataset.vividProfileGate = "blocked";
    showProfileGateNotice();
  }).then(() => {
    if (document.documentElement.dataset.vividProfileGate !== "blocked") finishVividProfileGate();
  }).finally(() => {
    if(profileEnforcementInFlight.get(uid)===task)profileEnforcementInFlight.delete(uid);
  });
  profileEnforcementInFlight.set(uid,task);
  return task;
}

async function enforceProfileSelectionNow(user) {
  if (!user?.uid) return;
  const page = location.pathname.split("/").filter(Boolean).pop() || "home.html";
  if (!KIDS_MODE_ENABLED && page === "parent-controls.html") {
    window.location.replace("profiles.html");
    return;
  }
  if (["profiles.html", "auth.html", "login.html", "forgot-password.html", "auth-diagnostics.html", "verify-email.html"].includes(page)) return;
  const redirectToProfiles = () => {
    rememberProfileReturnRoute();
    const key = PROFILE_GATE_REDIRECT_PREFIX + String(activeUser.uid);
    let alreadyRedirected = profileGateRedirectedUids.has(String(activeUser.uid));
    try {
      alreadyRedirected = alreadyRedirected || sessionStorage.getItem(key) === "1";
      if (!alreadyRedirected) sessionStorage.setItem(key, "1");
    } catch {}
    if (!alreadyRedirected) {
      profileGateRedirectedUids.add(String(activeUser.uid));
      window.location.replace("profiles.html");
      return;
    }
    // A repeated missing-claim callback must not start another navigation
    // cycle. Keep the page blocked and provide one deliberate route to profiles.
    showProfileGateNotice();
  };

  let activeUser = user;
  try {
    activeUser = await restoreProfileSession(user);
  } catch (error) {
    console.warn("Vivid could not restore the selected profile session:", error);
    document.documentElement.dataset.vividProfileGate = "blocked";
    showProfileGateNotice();
    return;
  }

  let tokenResult;
  try {
    tokenResult = await withAppShellTimeout(
      activeUser.getIdTokenResult(),
      8_000,
      "Your Vivid sign-in is taking too long to verify. Check your connection and retry."
    );
  } catch (error) {
    // A temporary token refresh failure must not send a signed-in viewer into
    // a selector loop. The next navigation/auth event can retry validation.
    console.warn("Vivid could not refresh the active profile token:", error);
    document.documentElement.dataset.vividProfileGate = "blocked";
    showProfileGateNotice();
    return;
  }

  // Profile mode comes only from the server-issued custom-token claim. Apply
  // the Kids route boundary before loading any page-specific experience.
  const claimedKids = tokenResult.claims.isKids === true;
  if (claimedKids && !KIDS_MODE_ENABLED) {
    redirectToProfiles();
    return;
  }
  if (claimedKids) {
    window.vividKidsMode = true;
    window.vividKidsProfile = { ageBand: "little", searchEnabled: false, autoplayEnabled: false };
    document.documentElement.dataset.vividKids = "true";
    document.body.dataset.vividKids = "true";
    const allowedKidsPages = new Set(["home.html", "search.html", "title.html", "watch.html", "library.html", "profiles.html"]);
    if (!allowedKidsPages.has(page)) {
      window.location.replace("home.html");
      return;
    }
  }

  // The Firebase custom-token claim is the server-issued source of truth.
  // Browser storage is only a convenience and can be unavailable or evicted
  // by Safari; never bounce a valid profile session back to the selector just
  // because its local active-profile key is missing.
  const claimedProfileId = typeof tokenResult.claims.profileId === "string"
    ? tokenResult.claims.profileId
    : "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(claimedProfileId)) {
    clearActiveProfileId(activeUser.uid);
    redirectToProfiles();
    return;
  }
  if (page === "parent-controls.html" && claimedProfileId !== "owner") {
    window.location.replace("profiles.html");
    return;
  }
  clearProfileGateRedirect(activeUser.uid);
  const storedProfileId = getActiveProfileId(activeUser.uid);
  if (storedProfileId !== claimedProfileId) {
    try { setActiveProfileId(activeUser.uid, claimedProfileId); }
    catch (error) { console.warn("Vivid could not persist the active profile locally:", error); }
  }
  const activeId = claimedProfileId;

  // The signed Firebase claims already identify the active profile, owner role,
  // Kids boundary and PIN-session presence. Avoid fetching every household
  // profile on ordinary catalogue pages; fetch the full summary only where
  // household metadata is actually required.
  const hasPinClaim = typeof tokenResult.claims.profileHasPin === "boolean";
  const needsProfileSummary = claimedKids ||
    ["my-downloads.html", "account.html", "parent-controls.html"].includes(page) ||
    !hasPinClaim;
  let activeProfile = {
    id: activeId,
    isOwner: activeId === "owner",
    isKids: claimedKids,
    hasPin: hasPinClaim ? tokenResult.claims.profileHasPin : false
  };
  if (needsProfileSummary) {
    try {
      const summary = await listProfileSummaries(activeUser);
      activeProfile = summary.profiles.find(profile => profile.id === activeId);
    } catch (error) {
      if (error?.code === "PROFILE_SESSION_REJECTED") {
        clearActiveProfileId(activeUser.uid);
        redirectToProfiles();
        return;
      }
      // Network/App Check/edge failures are not evidence of a bad profile.
      // Keep the already-authenticated route instead of bouncing between pages.
      console.warn("Vivid profile verification is temporarily unavailable; preserving the selected route:", error);
      if (claimedKids) syncNavigation();
      if (claimedKids && page === "search.html") {
        window.location.replace("home.html");
        return;
      }
      if (claimedKids && page === "home.html") {
        window.vividKidsProfileReady = true;
        window.dispatchEvent(new CustomEvent("vivid:kids-profile-ready", { detail: window.vividKidsProfile }));
      }
      if (tokenResult.claims.profileHasPin === true ||
          (typeof tokenResult.claims.profileHasPin !== "boolean" && typeof tokenResult.claims.profileSessionId === "string")) {
        try {
          if (!await validateProfileSession(activeUser, activeId)) {
            redirectToProfiles();
            return;
          }
          bindProfileActivity(activeUser, activeId);
        } catch (validationError) {
          console.warn("Vivid could not refresh profile-session verification:", validationError);
        }
      }
      return;
    }
  }

  if (!activeProfile) {
    clearActiveProfileId(activeUser.uid);
    redirectToProfiles();
    return;
  }
  if (page === "parent-controls.html" && activeProfile.isOwner !== true) {
    window.location.replace("profiles.html");
    return;
  }

  const activeIsKids = claimedKids || activeProfile.isKids === true;
  if (activeIsKids) {
    // Establish the Kids boundary before dispatching any page-specific event.
    // The signed token claim wins; mismatched profile metadata gets the strictest policy.
    window.vividKidsMode = true;
    document.documentElement.dataset.vividKids = "true";
    document.body.dataset.vividKids = "true";
    const kidsPolicyConfirmed = claimedKids === (activeProfile.isKids === true);
    window.vividKidsProfile = kidsPolicyConfirmed ? {
      ageBand: activeProfile.kidsAgeBand || "older",
      searchEnabled: activeProfile.kidsSearchEnabled === true,
      autoplayEnabled: activeProfile.kidsAutoplayEnabled === true
    } : { ageBand: "little", searchEnabled: false, autoplayEnabled: false };
    window.vividKidsProfileReady = true;

    const allowedKidsPages = new Set(["home.html", "search.html", "title.html", "watch.html", "library.html", "profiles.html"]);
    if (!claimedKids && !allowedKidsPages.has(page)) {
      window.location.replace("home.html");
      return;
    }
    if (page === "search.html" && !window.vividKidsProfile.searchEnabled) {
      window.location.replace("home.html");
      return;
    }
    syncNavigation();
    window.dispatchEvent(new CustomEvent("vivid:kids-profile-ready", { detail: window.vividKidsProfile }));
  }
  if (activeProfile.hasPin) {
    if (typeof tokenResult.claims.profileSessionId !== "string") {
      redirectToProfiles();
      return;
    }
    try {
      if (!await validateProfileSession(user, activeId)) {
        redirectToProfiles();
        return;
      }
    } catch (error) {
      // A transient verification outage must not invalidate a token that was
      // issued only after the server-side PIN flow completed.
      console.warn("Vivid could not refresh profile-session verification:", error);
    }
    bindProfileActivity(user, activeId);
  }
  if (page === "auth.html") window.location.replace("home.html");
}

let accountNavigationAttempt = 0;

// Public catalogue startup must not depend on Firebase being reachable.
// On Home only, fall back to public browsing without emitting auth-ready or
// weakening profile checks on protected routes.
function releaseHomeForPublicBrowsing(reason) {
  if (document.body?.dataset?.vividPage !== "home" ||
      document.documentElement.dataset.vividProfileGate !== "pending") return false;
  window.vividAuthUnavailable = true;
  document.getElementById("vivid-auth-bootstrap-recovery")?.remove();
  finishVividProfileGate();
  let notice = document.getElementById("vivid-auth-unavailable-notice");
  if (!notice) {
    notice = document.createElement("div");
    notice.id = "vivid-auth-unavailable-notice";
    notice.setAttribute("role", "status");
    notice.setAttribute("aria-live", "polite");
    notice.textContent = "Account services are temporarily unavailable. You can still browse Vivid.";
    Object.assign(notice.style, {
      position: "fixed", top: "max(12px, env(safe-area-inset-top))", left: "50%",
      transform: "translateX(-50%)", zIndex: "2147483003",
      width: "min(92vw, 520px)", padding: "12px 16px", borderRadius: "14px",
      background: "rgba(21,25,35,.96)", color: "#fff", textAlign: "center",
      font: "500 13px/1.45 system-ui,sans-serif", boxShadow: "0 8px 28px rgba(0,0,0,.28)"
    });
    document.body.append(notice);
  }
  console.warn("Vivid Home entered public browsing while authentication is unavailable:", reason);
  return true;
}

function syncAccountNavigation() {
  // Subscribe as soon as Firebase is available. onAuthStateChanged already
  // waits for the persisted user state before its first callback; awaiting
  // authStateReady() first only serializes the same startup work and delays
  // the profile gate on slower mobile browsers.
  const attempt = ++accountNavigationAttempt;
  const recoveryTimer = window.setTimeout(() => {
    if (attempt !== accountNavigationAttempt || window.vividAuthResolved === true) return;
    if (document.documentElement.dataset.vividProfileGate === "pending") {
      if (!releaseHomeForPublicBrowsing("Firebase auth bootstrap timed out")) {
        showAuthBootstrapRecoveryNotice();
      }
    }
  }, 9000);

  void (async () => {
    try {
      const [{ auth }, { onAuthStateChanged }] = await Promise.all([
        import("./firebase.js"),
        import("https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js")
      ]);

      onAuthStateChanged(auth, (user) => {
        window.clearTimeout(recoveryTimer);
        document.getElementById("vivid-auth-bootstrap-recovery")?.remove();
        let previousUid = "";
        try { previousUid = localStorage.getItem(PROFILE_SESSION_UID_KEY) || ""; } catch {}
        if (previousUid && previousUid !== String(user?.uid || "")) {
          clearActiveProfileId(previousUid);
          clearStoredProfileSession(previousUid);
          clearProfileGateRedirect(previousUid);
        }
        if (user?.uid) {
          try { localStorage.setItem(PROFILE_SESSION_UID_KEY, String(user.uid)); } catch {}
        } else {
          if (previousUid) { clearActiveProfileId(previousUid); clearStoredProfileSession(previousUid); }
          clearAllProfileGateRedirects();
          try { localStorage.removeItem(PROFILE_SESSION_UID_KEY); } catch {}
        }
        const destination = user ? "account.html" : "auth.html";
        document.querySelectorAll("#auth-link, [data-vivid-nav-auth], .vivid-nav-account, .vivid-nav-action").forEach((link) => {
          link.href = destination;
          link.setAttribute("aria-label", user ? "Open account" : "Sign in");
          const label = link.querySelector("span");
          if (label) label.textContent = user ? "Account" : "Sign in";
        });
        window.vividAuthUser = user || null;
        window.vividAuthResolved = true;
        window.vividAuthUnavailable = false;
        document.getElementById("vivid-auth-unavailable-notice")?.remove();
        if (!user) finishVividProfileGate();
        window.dispatchEvent(new CustomEvent("vivid:auth-ready", { detail: user || null }));
        if (user) void enforceProfileSelection(user);
      });
    } catch (error) {
      window.clearTimeout(recoveryTimer);
      console.warn("Vivid account navigation could not resolve the auth session:", error);
      document.querySelectorAll("#auth-link, [data-vivid-nav-auth], .vivid-nav-account, .vivid-nav-action")
        .forEach((link) => { if (!link.getAttribute("href")) link.href = "auth.html"; });
      if (attempt === accountNavigationAttempt &&
          document.documentElement.dataset.vividProfileGate === "pending" &&
          window.vividAuthResolved !== true) {
        if (!releaseHomeForPublicBrowsing(error)) showAuthBootstrapRecoveryNotice();
      }
    }
  })();
}
function showPostAuthNotice() {
  let message = "";
  try {
    message = sessionStorage.getItem("vivid:auth-success") || "";
    sessionStorage.removeItem("vivid:auth-success");
  } catch {}
  if (!message || document.getElementById("vivid-auth-success")) return;

  const notice = document.createElement("div");
  notice.id = "vivid-auth-success";
  notice.setAttribute("role", "status");
  notice.setAttribute("aria-live", "polite");
  notice.textContent = message;
  Object.assign(notice.style, {
    position: "fixed",
    top: "calc(env(safe-area-inset-top, 0px) + 16px)",
    left: "50%",
    transform: "translateX(-50%)",
    width: "max-content",
    maxWidth: "min(92vw, 560px)",
    boxSizing: "border-box",
    zIndex: "2147483000",
    padding: "14px 18px",
    border: "1px solid rgba(126, 231, 135, .45)",
    borderRadius: "14px",
    background: "rgba(15, 24, 19, .97)",
    color: "#b7f7c0",
    boxShadow: "0 12px 36px rgba(0, 0, 0, .35)",
    font: "600 14px/1.45 system-ui, sans-serif",
    textAlign: "center",
    opacity: "0",
    transition: "opacity 180ms ease"
  });
  document.body.appendChild(notice);
  requestAnimationFrame(() => { notice.style.opacity = "1"; });
  window.setTimeout(() => {
    notice.style.opacity = "0";
    window.setTimeout(() => notice.remove(), 220);
  }, 5200);
}

function initThemeToggle() {
  // Theme remains available to the document state, but the app shell stays
  // visually identical to the compact mobile navigation. Do not inject the
  // legacy light/dark control into app-page headers.
  if (currentPage() !== "landing") return;
  const root = document.documentElement;
  const nav = document.querySelector(".landing-header");
  if (!nav || nav.querySelector(".vivid-theme-toggle")) return;

  const button = document.createElement("button");
  button.type = "button";
  button.className = "vivid-theme-toggle";
  button.setAttribute("aria-label", "Switch to light mode");
  button.title = "Switch theme";
  button.innerHTML = '<i class="bi bi-sun" aria-hidden="true"></i>';

  const apply = (theme, persist = true) => {
    root.dataset.vividTheme = theme;
    button.innerHTML = theme === "light"
      ? '<i class="bi bi-moon-stars" aria-hidden="true"></i>'
      : '<i class="bi bi-sun" aria-hidden="true"></i>';
    button.setAttribute("aria-label", theme === "light" ? "Switch to dark mode" : "Switch to light mode");
    if (persist) { try { localStorage.setItem("vivid:theme", theme); } catch {} }
  };

  button.addEventListener("click", () => apply(root.dataset.vividTheme === "light" ? "dark" : "light"));
  apply(root.dataset.vividTheme, false);

  const action = nav.querySelector(".vivid-nav-action, .landing-signin");
  if (action?.parentElement === nav) nav.insertBefore(button, action);
  else nav.appendChild(button);
}

function ensureSkipLink() {
  const main = document.querySelector("main");
  if (!main) return;
  if (!main.id) main.id = "main-content";
  if (document.querySelector(".vivid-skip-link")) return;
  const skip = document.createElement("a");
  skip.className = "vivid-skip-link";
  skip.href = "#" + main.id;
  skip.textContent = "Skip to main content";
  document.body.prepend(skip);
}

function setPageIdentity() {
  let authorMeta = document.querySelector('meta[name="author"]');
  if (!authorMeta) {
    authorMeta = document.createElement("meta");
    authorMeta.name = "author";
    document.head.appendChild(authorMeta);
  }
  authorMeta.content = "Johnson Kyei Baffour";

  const page = document.body?.dataset?.vividPage || "unknown";
  document.documentElement.dataset.vividPage = page;
  document.documentElement.dataset.vividApp = "vivid-cinema";
  if (!document.title || document.title === "Welcome to Vivid Cinema") {
    document.title = page === "home" ? "Home · Vivid Cinema" : VIVID_CONFIG.appName;
  }
}

function ensureBackControl() {
  const main = document.querySelector("main");
  if (!main) return;
  const page = document.body?.dataset?.vividPage || "";
  let back = document.querySelector("[data-vivid-back]");
  if (page === "profiles") {
    back?.remove();
    return;
  }

  const previous = previousVividRoute();
  const rootPage = ["home", "landing", "live"].includes(page);
  if (rootPage && !previous) {
    back?.remove();
    return;
  }

  if (!back) {
    back = document.createElement("a");
    back.className = "vivid-page-back";
    back.dataset.vividBack = "true";
    back.innerHTML = '<span aria-hidden="true">‹</span><span>Back</span>';
    main.prepend(back);
  }
  // Keep the anchor useful without JavaScript; the click handler resolves the
  // same internal route stack and uses browser history when that entry exists.
  back.href = previous || "home.html";
  back.setAttribute("aria-label", "Go back to the previous page");
  back.title = "Back to previous page";
}

function initNativeBackNavigation() {
  let native = false;
  try { native = Boolean(window.Capacitor?.isNativePlatform?.()); } catch {}
  if (!native || window.__vividNativeBackNavigationReady) return;

  const plugin = window.Capacitor?.Plugins?.VividNavigation;
  if (!plugin?.addListener || typeof plugin.exitApp !== "function") return;
  window.__vividNativeBackNavigationReady = true;

  plugin.addListener("backButton", ({ canGoBack = false } = {}) => {
    // Dismiss the top native HTML dialog before navigating away from its page.
    const dialogs = [...document.querySelectorAll("dialog[open]")];
    const activeDialog = dialogs.at(-1);
    if (activeDialog) {
      activeDialog.close();
      return;
    }

    const moreMenu = document.querySelector(".vivid-native-more-menu:not([hidden])");
    if (moreMenu) {
      moreMenu.hidden = true;
      document.querySelector("[data-vivid-more-navigation]")?.setAttribute("aria-expanded", "false");
      return;
    }

    const playerOverlay = document.querySelector("#player-overlay");
    if (playerOverlay && !playerOverlay.hidden) {
      window.dispatchEvent(new CustomEvent("vivid:android-back"));
      return;
    }

    const action = resolveAndroidBackAction({
      currentRoute: currentRoute(),
      stack: readNavigationStack(),
      canGoBack,
      historyLength: history.length
    });

    if (action.type === "route") {
      writeNavigationStack(action.stack);
      location.assign(new URL(action.route, location.origin).href);
      return;
    }
    if (action.type === "history") {
      history.back();
      return;
    }
    void plugin.exitApp().catch(error => {
      console.warn("Vivid could not close the Android activity:", error);
    });
  }).catch(error => {
    window.__vividNativeBackNavigationReady = false;
    console.warn("Vivid Android Back navigation could not initialize:", error);
  });
}

function initCinematicFocusNavigation() {
  const selector = [
    ".vivid-card[tabindex]",
    ".vivid-feature-card[tabindex]",
    ".vivid-cast[tabindex]",
    ".vivid-similar-card[tabindex]",
    ".vivid-video-card[tabindex]",
    ".vivid-watch-rec-card[tabindex]"
  ].join(",");

  const visible = (item) => item && item.offsetParent !== null && item.getClientRects().length > 0;
  const railFor = (target) => target.closest(".vivid-rail, .vivid-library-continue-rail, .vivid-library-shelf, .vivid-watch-rec-rail, .vivid-cast-list, .vivid-similar-rail, .vivid-video-rail") || target.parentElement;

  document.addEventListener("keydown", event => {
    if (!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key)) return;
    const target = event.target.closest(selector);
    if (!target || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    const rail = railFor(target);
    if (!rail) return;

    const items = [...rail.querySelectorAll(selector)].filter(visible);
    const index = items.indexOf(target);
    if (index < 0) return;

    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const nextIndex = index + (event.key === "ArrowRight" ? 1 : -1);
      if (!items[nextIndex]) return;
      event.preventDefault();
      items[nextIndex].focus({ preventScroll: true });
      items[nextIndex].scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
      return;
    }

    // Vertical navigation is scoped to sibling rails/sections instead of the
    // entire document, preventing a Down press from jumping into an unrelated
    // card far below the current shelf.
    const currentRect = target.getBoundingClientRect();
    const currentSection = target.closest("section, main, .vivid-section, .vivid-rail-wrap") || rail.parentElement;
    const candidates = [...(currentSection || document).querySelectorAll(selector)]
      .filter(item => item !== target && visible(item) && railFor(item) !== rail);

    const direction = event.key === "ArrowDown" ? 1 : -1;
    const vertical = candidates
      .map(item => ({ item, rect: item.getBoundingClientRect() }))
      .filter(({ rect }) => direction > 0
        ? rect.top > currentRect.top + 8
        : rect.bottom < currentRect.bottom - 8)
      .map(({ item, rect }) => ({
        item,
        distance:
          Math.abs((rect.left + rect.width / 2) - (currentRect.left + currentRect.width / 2)) +
          Math.abs(rect.top - currentRect.top) * 0.45
      }))
      .sort((a, b) => a.distance - b.distance)[0];

    if (!vertical) return;
    event.preventDefault();
    vertical.item.focus({ preventScroll: true });
    vertical.item.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }, true);
}

function ensureAppShellStyles() {
  if (document.querySelector('link[data-vivid-app-shell-styles]')) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "./styles/vivid-app-shell.css?v=17";
  link.dataset.vividAppShellStyles = "true";
  document.head.appendChild(link);
}

function initHeaderScrollBehavior() {
  if (document.body.classList.contains("vivid-sidebar-layout")) return;
  const headers = [...document.querySelectorAll(".vivid-topbar, .vivid-unified-header, .vivid-discovery-nav, .vivid-library-nav, .vivid-title-nav, .vivid-watch-nav")];
  if (!headers.length) return;
  let lastY = Math.max(0, window.scrollY || 0);
  let ticking = false;
  const update = () => {
    const y = Math.max(0, window.scrollY || 0);
    const delta = y - lastY;
    headers.forEach(header => {
      header.classList.toggle("is-scrolled", y > 18);
      if (y < 72) header.classList.remove("vivid-header-hidden");
      else if (delta > 7) header.classList.add("vivid-header-hidden");
      else if (delta < -7) header.classList.remove("vivid-header-hidden");
    });
    if (Math.abs(delta) > 2) lastY = y;
    ticking = false;
  };
  window.addEventListener("scroll", () => {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(update);
  }, { passive: true });
  update();
}

function initAppShell() {
  if (initialized) return;
  initialized = true;

  // Start the home profile/auth gate before any navigation enhancement runs.
  // Navigation is progressive UI: a drawer error must never prevent the
  // catalogue from starting or leave the first-paint screen covering the app.
  const isHomePage = document.body?.dataset?.vividPage === "home";
  if (isHomePage) syncAccountNavigation();

  ensureAppShellStyles();
  setStandaloneExperience();
  document.body.classList.add("vivid-app-experience");
  document.documentElement.dataset.vividReady = "false";
  const storedTheme = (() => { try { return localStorage.getItem("vivid:theme"); } catch { return null; } })();
  document.documentElement.dataset.vividTheme = storedTheme === "light" ? "light" : "dark";
  setViewportState();
  setConnectionState();
  setPageIdentity();
  if (window.vividDownloads?.available === true) {
    document.body.classList.add("vivid-windows-desktop");
  }
  syncVividBranding();
  showPostAuthNotice();
  try {
    syncNavigation();
  } catch (error) {
    // Keep the original page navigation usable if the enhanced drawer fails.
    // The authentication/profile gate has already started above.
    console.warn("Vivid enhanced navigation could not initialize; keeping page navigation available:", error);
  }
  initHeaderScrollBehavior();
  initThemeToggle();
  recordCurrentRoute();
  initNativeBackNavigation();
  ensureBackControl();
  ensureSkipLink();
  initCinematicFocusNavigation();
  initStandaloneBackGesture();

  window.addEventListener("resize", setViewportState, { passive: true });
  window.addEventListener("online", setConnectionState);
  window.addEventListener("offline", setConnectionState);

  document.addEventListener("click", trackInternalNavigation, true);
  document.addEventListener("click", navigateToPreviousVividPage);

  // Authentication has already started before navigation enhancements.
  requestAnimationFrame(() => {
    document.documentElement.dataset.vividReady = "true";
    // Third-party icon glyphs are decorative: preload them at low priority,
    // then apply their stylesheet only after the document has had a paint.
    requestAnimationFrame(() => {
      document.querySelectorAll('link[rel="preload"][as="style"][data-vivid-deferred-stylesheet]').forEach(link => {
        link.rel = "stylesheet";
        link.removeAttribute("as");
        link.removeAttribute("fetchpriority");
      });
    });
    const scheduleIdle = (callback, timeout = 1800) => {
      if ("requestIdleCallback" in window) window.requestIdleCallback(callback, { timeout });
      else window.setTimeout(callback, Math.min(timeout, 900));
    };
    if (!isHomePage) scheduleIdle(() => { syncAccountNavigation(); }, 1200);
    scheduleIdle(() => { afterVividProfileGate(() => { void import("./google-tag.js").catch(() => {}); }); }, 1800);
    scheduleIdle(() => { afterVividProfileGate(() => { void import("./achievements.js").catch(error => console.warn("Vivid achievements could not initialize:", error)); }); }, 2200);
    scheduleIdle(() => { void import("./pwa.js").catch(error => console.warn("Vivid offline support could not initialize:", error)); }, 2400);
    scheduleIdle(() => { afterVividProfileGate(() => { void import("./analytics.js").catch(() => {}); }); }, 3000);
    scheduleIdle(() => { afterVividProfileGate(() => { void import("./vivid-pulse.js").catch(error => console.warn("Vivid background telemetry unavailable:", error)); }); }, 3800);
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initAppShell, { once: true });
} else {
  initAppShell();
}

export { initAppShell, MOBILE_BREAKPOINT };