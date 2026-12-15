import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("premium PWA shell keeps four direct mobile destinations and a More menu", () => {
  const shell = read("../scripts/app-shell.js");
  const mobileNav = shell.slice(shell.indexOf("function syncMobileNavigation()"), shell.indexOf("function syncKidsNavigation()"));
  assert.ok(mobileNav.includes('navLink("home.html", "bi-house-fill", "Home"'));
  assert.ok(mobileNav.includes('navLink("collection.html?collection=movies", "bi-film", "Movies"'));
  assert.ok(mobileNav.includes('navLink("collection.html?collection=tv", "bi-tv", "Series"'));
  assert.ok(mobileNav.includes('navLink("anime.html", "bi-stars", "Anime"'));
  assert.match(mobileNav, /data-vivid-more-navigation/);
  assert.equal((mobileNav.match(/navLink\(/g) || []).length, 4);
  assert.ok(mobileNav.includes(`.join("")`));
});

test("mobile navigation distributes all five destinations across the full bar", () => {
  const css = read("../styles/vivid-shell.css");
  assert.match(css, /\.vivid-mobile-nav\.vivid-v2-mobile-nav\s*\{[^}]*display:\s*grid/s);
  assert.match(css, /grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /justify-content:\s*stretch/);
  const glass = read("../styles/vivid-liquid-glass.css");
  assert.match(glass, /grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(glass, /\.vivid-mobile-nav :is\(a, button\)/);
  const premium = read("../styles/vivid-premium-experience.css");
  const appShellCss = read("../styles/vivid-app-shell.css");
  assert.doesNotMatch(premium, /Unified Vivid navigation|vivid-sidebar-layout/);
  assert.match(appShellCss, /Unified Vivid navigation/);
  assert.match(appShellCss, /grid-template-columns:\s*repeat\(5/);
  assert.doesNotMatch(premium, /grid-template-columns:\s*repeat\(7/);
  const appShell = read("../scripts/app-shell.js");
  const moreStart = appShell.indexOf("function syncMoreNavigation(");
  const moreEnd = appShell.indexOf("function syncMobileNavigation()", moreStart);
  const moreMenu = appShell.slice(moreStart, moreEnd);
  assert.match(moreMenu, /role", "menu"/);
  assert.match(moreMenu, /role", "menuitem"/);
  assert.match(moreMenu, /event.key === "ArrowDown"/);
  assert.match(moreMenu, /event.key === "Escape"/);
});

test("premium PWA experience styles are loaded globally and respect reduced motion", () => {
  const shell = read("../scripts/app-shell.js");
  const worker = read("../service-worker.js");
  const css = read("../styles/vivid-app-shell.css");
  assert.match(shell, /vivid-app-shell\.css\?v=19/);
  assert.match(shell, /vivid-app-experience/);
  assert.match(worker, /vivid-cinema-shell-v\d+/);
  assert.match(worker, /vivid-app-shell\.css\?v=19/);
  assert.match(css, /@view-transition\s*\{\s*navigation:\s*auto;/);
  assert.match(css, /grid-template-columns:\s*repeat\(5/);
  assert.match(css, /aria-current="page"/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});


test("installed iOS PWA gets a standalone app shell and safe-area-aware content", () => {
  const shell = read("../scripts/app-shell.js");
  const worker = read("../service-worker.js");
  const css = read("../styles/vivid-app-shell.css");
  assert.match(shell, /function setStandaloneExperience\(\)/);
  assert.match(shell, /display-mode:\s*standalone/);
  assert.match(shell, /vivid-ios-standalone/);
  assert.match(shell, /apple-mobile-web-app-status-bar-style/);
  assert.match(shell, /vivid-app-shell\.css\?v=19/);
  assert.match(worker, /vivid-cinema-shell-v\d+/);
  assert.match(worker, /vivid-app-shell\.css\?v=19/);
  assert.match(css, /env\(safe-area-inset-bottom/);
  assert.match(css, /overscroll-behavior-y:\s*contain/);
});


test("installed iOS PWA supports an edge-swipe back gesture without hijacking players", () => {
  const shell = read("../scripts/app-shell.js");
  const css = read("../styles/vivid-app-shell.css");
  assert.match(shell, /function initStandaloneBackGesture\(\)/);
  assert.match(shell, /touchstart/);
  assert.match(shell, /touchend/);
  assert.match(shell, /touch.clientX > 22/);
  assert.match(shell, /dx < 112/);
  assert.match(shell, /video, iframe/);
  assert.match(shell, /history.back\(\)/);
  assert.match(css, /touch-action:\s*manipulation/);
});


test("canonical design tokens are available to the app shell and public landing page", () => {
  const shell = read("../scripts/app-shell.js");
  const worker = read("../service-worker.js");
  const landing = read("../index.html");
  const tokenFiles = ["tokens", "typography", "spacing", "motion", "theme"];
  const appShellCss = read("../styles/vivid-app-shell.css");
  assert.match(shell, /function ensureAppShellStyles\(\)/);
  assert.ok(shell.includes("vivid-app-shell.css?v=19"));
  assert.ok(worker.includes("vivid-app-shell.css?v=19"));
  for (const name of tokenFiles) {
    assert.ok(worker.includes(`styles/${name}.css?v=1`));
    assert.ok(landing.includes(`styles/${name}.css?v=1`));
    assert.ok(landing.includes(`data-vivid-design-system="${name}"`));
    assert.ok(appShellCss.includes(`styles/${name}.css`));
    assert.ok(read(`../styles/${name}.css`).length > 100);
  }
  assert.match(worker, /vivid-cinema-shell-v\d+/);
  assert.ok(worker.includes("vivid-rounded-cards.css?v=round-1"));
});

test("design tokens define restrained cinematic surfaces, type, spacing and reduced motion", () => {
  const tokens = read("../styles/tokens.css");
  const typography = read("../styles/typography.css");
  const spacing = read("../styles/spacing.css");
  const motion = read("../styles/motion.css");
  const theme = read("../styles/theme.css");
  assert.match(tokens, /--vivid-color-background/);
  assert.match(tokens, /--vivid-color-surface-3/);
  assert.match(tokens, /--vivid-color-accent/);
  assert.match(tokens, /--vivid-radius-lg/);
  assert.match(tokens, /--vivid-focus-ring/);
  assert.match(theme, /--vivid-theme-focus/);
  assert.match(typography, /--vivid-type-display/);
  assert.match(typography, /--vivid-type-page-title/);
  for (const value of ["4px", "8px", "12px", "16px", "24px", "32px", "48px", "64px", "96px"]) {
    assert.ok(spacing.includes(value), `spacing scale is missing ${value}`);
  }
  assert.match(motion, /prefers-reduced-motion:\s*reduce/);
  assert.match(theme, /data-vivid-theme="light"/);
});

test("all Vivid top navigation uses one safe-area inset without external top margins", () => {
  const css = read("../styles/vivid-audit-fixes.css");
  assert.match(css, /--vivid-top-safe-inset:\s*env\(safe-area-inset-top,\s*0px\)/);
  assert.match(css, /padding-block-start:\s*calc\(var\(--vivid-top-chrome-gap\) \+ var\(--vivid-top-safe-inset\)\)/);
  assert.match(css, /margin-block-start:\s*0\s*!important/);
  assert.match(css, /\.vivid-topbar\s*\{\s*top:\s*0\s*!important/);
  assert.doesNotMatch(css, /margin-top:\s*max\(10px,\s*env\(safe-area-inset-top/);
  for (const path of ["../home.html", "../index.html", "../discover.html", "../collection.html"]) {
    const html = read(path);
    assert.match(html, /viewport-fit=cover/, path + " must opt into safe-area layout");
  }
});


test("desktop navigation exposes the complete destination set in grouped sections", () => {
  const shell = read("../scripts/app-shell.js");
  const start = shell.indexOf("function buildPrimaryLinks(page)");
  const end = shell.indexOf("function buildSearchControl()", start);
  const builder = shell.slice(start, end);
  for (const destination of ["Home", "Discover", "For You", "Trending", "Movies", "Series", "Anime", "Live", "News", "Library", "Offline", "Account", "African Stories"]) {
    assert.ok(destination === "African Stories" ? builder.includes("africanStoriesNavLink") : builder.includes(destination), "desktop navigation is missing " + destination);
  }
  assert.match(builder, /navGroup\("Explore"/);
  assert.match(builder, /navGroup\("Your space"/);
  assert.match(shell, /vivid-sidebar-layout/);
  assert.match(shell, /data-vivid-sidebar-toggle/);
  assert.match(shell, /aria-controls", "vivid-primary-navigation"/);
});

test("the shared sidebar normalizes legacy Anime, guide and authentication headers", () => {
  const shell = read("../scripts/app-shell.js");
  assert.match(shell, /function ensureSidebarNavigation\(\)/);
  assert.match(shell, /header\.vap-header/);
  assert.match(shell, /header\.guide-header/);
  assert.match(shell, /header\.downloads-header/);
  assert.match(shell, /header\.nav\.container/);
  assert.match(shell, /document\.body\.prepend\(header\)/);
  assert.match(shell, /header\.classList\.add\("vivid-topbar", "vivid-sidebar-header"\)/);
  assert.match(shell, /if \(document\.body\.classList\.contains\("vivid-sidebar-layout"\)\) return/);
  assert.match(shell, /\["profiles", "profiles\.html"\]/);
  for (const page of ["anime-premium-library.html", "anime-streaming.html", "free-movies.html", "tv-shows.html", "offline-downloads.html", "downloads.html", "community.html", "african-stories-admin.html"]) {
    assert.match(read("../" + page), /scripts\/app-shell\.js/);
  }
});

test("tablet and desktop navigation uses a permanent compact rail", () => {
  const shell = read("../scripts/app-shell.js");
  const start = shell.indexOf("function syncDesktopNavigation()");
  const end = shell.indexOf("function syncMoreNavigation(", start);
  const desktop = shell.slice(start, end);
  const css = read("../styles/vivid-app-shell.css");
  assert.match(desktop, /vivid-sidebar-expanded/);
  assert.match(desktop, /aria-pressed/);
  assert.match(desktop, /data-vivid-sidebar-toggle/);
  assert.doesNotMatch(desktop, /vivid-navigation-trigger|vivid-navigation-backdrop|pageScrollLock|lockPageScroll|unlockPageScroll|scrollTo\(/);
  assert.match(css, /width:76px!important/);
  assert.match(css, /padding-left:88px!important/);
  assert.match(css, /:hover/);
  assert.match(css, /overflow-y:auto!important/);
  assert.doesNotMatch(css, /vivid-navigation-trigger|vivid-navigation-backdrop|body\.vivid-sidebar-open/);
  assert.match(css, /@media\s*\(max-width:\s*640px\)/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

test("mobile More menu keeps all primary destinations reachable", () => {
  const shell = read("../scripts/app-shell.js");
  const start = shell.indexOf("function syncMoreNavigation(");
  const end = shell.indexOf("function syncMobileNavigation()", start);
  const more = shell.slice(start, end);
  for (const destination of ["Home", "Discover", "For You", "Trending", "Movies", "Series", "Anime", "Live", "Library", "News", "Search", "Account"]) {
    assert.ok(more.includes(destination), "mobile More menu is missing " + destination);
  }
  assert.match(more, /window\.vividDownloads\?\.available/);
  assert.match(more, /event\.key === "Escape"/);
});


test("shared viewport stylesheet owns the home rail pseudo-element reset", () => {
  const home = read("../styles/vivid-home.css");
  const viewport = read("../styles/vivid-viewport.css");
  const reset = /\.vivid-rail::after,\s*\.vivid-cinema-home \.vivid-rail::after\s*\{\s*content:none!important;\s*display:none!important;\s*\}/;
  assert.match(viewport, reset);
  assert.doesNotMatch(home, reset);
});


test("desktop compact rail has an accessible pin toggle and no external drawer trigger", () => {
  const shell = read("../scripts/app-shell.js");
  const start = shell.indexOf("function syncDesktopNavigation()");
  const end = shell.indexOf("function syncMoreNavigation(", start);
  const desktop = shell.slice(start, end);
  assert.match(desktop, /data-vivid-sidebar-toggle/);
  assert.match(desktop, /aria-controls/);
  assert.match(desktop, /aria-expanded/);
  assert.match(desktop, /aria-pressed/);
  assert.match(desktop, /Expand navigation/);
  assert.match(desktop, /Collapse navigation/);
  assert.match(desktop, /addEventListener\("click"/);
  assert.doesNotMatch(desktop, /vivid-navigation-trigger|vivid-navigation-backdrop|event\.key !== "Tab"/);
});

test("public landing page shares the canonical visual foundation and offline cache", () => {
  const landing = read("../index.html");
  const worker = read("../service-worker.js");
  assert.match(landing, /class="vivid-landing vivid-app-experience"/);
  assert.match(landing, /styles\/vivid-unified-experience\.css\?v=6/);
  assert.match(worker, /vivid-unified-experience\.css\?v=6/);
  assert.match(worker, /vivid-cinema-shell-v455/);
});

test("static build applies the shared design layer to every non-app-shell page", () => {
  const build = read("../automation/build-static-dist.mjs");
  assert.match(build, /vivid-unified-experience\.css\?v=6/);
  assert.match(build, /vivid-app-experience/);
  assert.match(build, /scripts\/app-shell\.js/);
  assert.ok(build.indexOf("generateSeoAssets(output)") < build.lastIndexOf("addNativeEnhancements(output)"));
});
