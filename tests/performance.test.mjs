import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => readFile(path.join(root, file), "utf8");

test("legacy Windows profile preserves document scrolling and removes GPU-heavy glass effects", async () => {
  const css = await read("styles/vivid-performance.css");
  const profile = await read("scripts/performance-profile.js");
  assert.match(css, /html\.vivid-performance-legacy\s*\{[\s\S]*?overflow-y:\s*auto\s*!important/);
  assert.match(css, /html\.vivid-performance-legacy\.vivid-search-open[\s\S]*?overflow-y:\s*hidden\s*!important/);
  assert.match(css, /backdrop-filter:\s*none\s*!important/);
  assert.match(css, /::view-transition-new\(root\)[\s\S]*?animation:\s*none\s*!important/);
  assert.match(profile, /cores > 0 && cores <= 2/);
  assert.match(profile, /memory > 0 && memory <= 4/);
});

test("home trending animation avoids forced synchronous layout and repeated fallback requests", async () => {
  const source = await read("scripts/home-breathe.js");
  assert.doesNotMatch(source, /offsetWidth|offsetHeight|getBoundingClientRect\(/, "animation must not force synchronous layout");
  assert.ok(source.includes("document.hidden || !artVisible"), "background tabs and offscreen artwork should not keep cycling");
  assert.match(source, /const legacyPerformance = document\.documentElement\.classList\.contains\("vivid-performance-legacy"\)/, "detect the constrained-hardware profile");
  assert.match(source, /const reduceMotion = window\.matchMedia\("\(prefers-reduced-motion: reduce\)"\)\.matches/, "detect the user's reduced-motion preference");
  assert.match(source, /if \(legacyPerformance \|\| reduceMotion \|\| !art \|\| !artVisible \|\| document\.hidden\)/, "stop ambient rotation for legacy hardware, reduced motion, missing/offscreen artwork, and background tabs");
  assert.doesNotMatch(source, /if \(!latest\.length\) latest = await loadDirectTrending\(\)/, "the interval must not repeatedly fetch TMDB when the rail is empty");
});


test("Home paints shelves independently and defers secondary shelves until near the viewport", async () => {
  const source=await read("script.js");
  const batch=source.slice(source.indexOf("async function loadSectionBatch(keys){"),source.indexOf("async function loadMoreSection"));
  const home=source.slice(source.indexOf("async function loadHome(){"),source.indexOf("let searchDialog"));
  assert.ok(batch.includes("Promise.all(keys.map(async key=>"));
  assert.match(home,/new IntersectionObserver/);
  assert.match(home,/rootMargin:"700px 0px"/);
  assert.match(batch,/vivid:home-trending-ready/);
  assert.ok(!source.includes("initFeatureStrip();void loadHome()"));
});

test("Home ambient artwork shares trending data and TMDB uses browser HTTP caching", async () => {
  const home=await read("script.js"),breathe=await read("scripts/home-breathe.js"),tmdb=await read("scripts/tmdb.js");
  assert.match(home,/vivid:home-trending-ready/);
  assert.match(breathe,/vivid:home-trending-ready/);
  assert.match(breathe, /new IntersectionObserver/);
  assert.match(breathe, /artVisible/);
  assert.match(breathe, /clearInterval\(timer\)/);
  assert.match(breathe, /document.addEventListener\("visibilitychange", syncAmbientRotation\)/);
  assert.doesNotMatch(breathe,/tmdbApi|loadDirectTrending/);
  assert.match(tmdb,/cache: "default"/);
});


test("Newsroom refreshes are single-flight and visibility changes are throttled", async () => {
  const source = await read("scripts/newsroom.js");
  assert.match(source, /let newsFeedLoading = false/);
  assert.match(source, /if \(newsFeedLoading\) return/);
  assert.match(source, /now - lastNewsFetchAt < 30000/);
  assert.match(source, /loadNewsFeed\(\{ force: true \}\)/);
  assert.match(source, /finally \{\s*newsFeedLoading = false/);
  assert.match(source, /if \(!document.hidden\) loadNewsFeed\(\{ quiet: true \}\)/);
});

test("low-end Windows offline library disables expensive card motion and modal blur", async () => {
  const css = await read("styles/my-downloads.css");
  assert.match(css, /html\.vivid-performance-legacy \.offline-media-card[\s\S]*?transition:none!important/);
  assert.match(css, /html\.vivid-performance-legacy \.offline-media-card:hover[\s\S]*?transform:none!important/);
  assert.match(css, /html\.vivid-performance-legacy \.offline-player-loading-spinner\{animation:none!important\}/);
  assert.match(css, /html\.vivid-performance-legacy \.offline-title-dialog::backdrop\{background:rgba\(2,4,9,\.94\)!important\}/);
});

test("offline progress updates patch only the matching download row", async () => {
  const source=await read("scripts/downloads/desktop-offline.js");
  assert.match(source,/data-job-id=/);
  assert.ok(source.includes("function updateJobProgress(job)"));
  assert.ok(source.includes("else updateJobProgress(jobs[index])"));
  assert.ok(source.includes("function patchPosterArtwork(media,poster)"));
  assert.ok(source.includes("patchPosterArtwork(media,poster)"));
  assert.ok(!source.includes("if(changed)render()"), "poster enrichment must not rebuild the scrolling download grid");
});

test("watch page disables expensive ambient blur animation and overlay", async () => {
  const css = await read("styles/vivid-atmosphere.css");
  assert.match(css, /body\.vivid-watch-page\.vivid-atmosphere::before\{animation:none;filter:none/);
  assert.match(css, /body\.vivid-watch-page\.vivid-atmosphere::after\{display:none\}/);
});

test("noncritical analytics, telemetry and PWA modules do not block app-shell evaluation", async () => {
  const appShell = await read("scripts/app-shell.js");
  for (const module of ["google-tag", "vivid-pulse", "pwa", "analytics", "achievements"]) {
    assert.ok(!appShell.includes('import "./' + module + '.js";'), module + " must not be a blocking static import");
    assert.ok(appShell.includes('import("./' + module + '.js")'), module + " should load after first paint");
  }
});

test("app shell routes Back through its saved previous internal Vivid route", async () => {
  const appShell = await read("scripts/app-shell.js");
  assert.ok(appShell.includes('const NAV_STACK_KEY = "vivid:navigation-stack:v1"'));
  assert.ok(appShell.includes("function recordCurrentRoute()"));
  assert.ok(appShell.includes("function trackInternalNavigation(event)"));
  assert.ok(appShell.includes("location.assign(new URL(previous, location.origin).href)"));
  assert.ok(appShell.indexOf("recordCurrentRoute();") < appShell.indexOf("ensureBackControl();"));
  assert.ok(appShell.includes("scheduleIdle(() => { syncAccountNavigation(); }, 1200)"));
});

test("first-time service-worker installation does not force an extra page reload", async () => {
  const pwa = await read("scripts/pwa.js");
  assert.ok(pwa.includes("const hadController = Boolean(navigator.serviceWorker.controller)"));
  assert.ok(pwa.includes("if (hadController) {"));
  assert.ok(pwa.includes('navigator.serviceWorker.addEventListener("controllerchange"'));
});

test("Home loads the intelligent search engine only when search is opened or used", async () => {
  const source = await read("script.js");
  assert.doesNotMatch(source, /^import .* from ["']\.\/scripts\/search\.js["']/m);
  assert.match(source, /function loadSearchModule\(\)[\s\S]*?import\(["']\.\/scripts\/search\.js["']\)/);
  assert.match(source, /async function showRecentSearches\(\)[\s\S]*?await loadSearchModule\(\)/);
  assert.match(source, /async function runSearch\(q\)[\s\S]*?await loadSearchModule\(\)/);
  assert.match(source, /searchInput\?\.focus\(\{preventScroll:true\}\)/);
});

test("home entry point does not import unused named bindings", async () => {
  const source = await read("script.js");
  assert.doesNotMatch(source, /\bgetHomeSections\b/);
  assert.doesNotMatch(source, /\brequestReleaseAlerts\b/);
  assert.doesNotMatch(source, /\bclearRecentSearches\b/);
});

test("static icons and fonts have explicit reusable cache headers", async () => {
  const headers = (await read("_headers")).replace(/\r\n/g, "\n");
  for (const extension of ["svg", "avif", "gif", "ico"]) {
    for (const pattern of [`/*.${extension}`, `/**/*.${extension}`]) {
      assert.ok(headers.includes(`${pattern}\n  Cache-Control: public, max-age=604800, stale-while-revalidate=2592000`));
    }
  }
  for (const extension of ["woff2", "woff"]) {
    for (const pattern of [`/*.${extension}`, `/**/*.${extension}`]) {
      assert.ok(headers.includes(`${pattern}\n  Cache-Control: public, max-age=2592000, stale-while-revalidate=2592000`));
    }
  }
});

test("Electron defers torrent and updater dependencies until their features are used", async () => {
  const main = await read("desktop/main.cjs");
  const startupImports = main.slice(0, main.indexOf("const appRoot"));
  assert.doesNotMatch(startupImports, /require\(["']\.\/download-engine\.cjs["']\)/);
  assert.doesNotMatch(startupImports, /require\(["']electron-updater["']\)/);
  assert.match(main, /function ensureDownloadEngine\(\)/);
  const downloadHelper = main.slice(main.indexOf("function ensureDownloadEngine"), main.indexOf("function nativePlayerExecutablePath"));
  const downloadIpc = main.slice(main.indexOf("function configureDownloadEngine"), main.indexOf("function configureAutoUpdates"));
  assert.match(downloadHelper, /downloadEngine = new DesktopDownloadEngine/);
  assert.doesNotMatch(downloadIpc, /new DesktopDownloadEngine/);
  assert.match(main, /function ensureAutoUpdater\(\)/);
  assert.match(main, /VIVID_PERF_DIAGNOSTICS/);
  const ready = main.slice(main.indexOf("app.whenReady()"), main.indexOf('app.on("window-all-closed"'));
  assert.doesNotMatch(ready, /new DesktopDownloadEngine/);
  assert.match(main, /markStartup\("window-ready-to-show"\)/);
  assert.match(main, /markStartup\("first-app-page-loaded"\)/);
});

test("Home defers fonts, icon CSS, ambient effects and hero video until after first paint", async () => {
  const home = await read("home.html");
  const loader = await read("scripts/home-optional-resources.js");
  const worker = await read("service-worker.js");
  assert.ok(home.includes('rel="preload" as="style" fetchpriority="low" href="https://fonts.googleapis.com/css2'));
  assert.ok(home.includes('rel="preload" as="style" fetchpriority="low" href="https://cdn.jsdelivr.net/npm/bootstrap-icons'));
  assert.equal(home.includes('rel="stylesheet" href="https://fonts.googleapis.com/css2'), false);
  assert.equal(home.includes('rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap-icons'), false);
  assert.doesNotMatch(home, /scripts\/(?:atmosphere|home-breathe|tflix-hero|pwa)\.js/);
  const shell = await read("scripts/app-shell.js");
  assert.match(home, /scripts\/app-shell\.js/);
  assert.match(shell, /import\("\.\/home-optional-resources\.js"\)/);
  assert.match(shell, /afterVividProfileGate\(/);
  assert.match(loader, /requestAnimationFrame/);
  assert.match(loader, /requestIdleCallback/);
  assert.match(loader, /fonts\.googleapis\.com\/css2/);
  assert.match(loader, /bootstrap-icons\.css/);
  assert.match(loader, /import\("\.\/atmosphere\.js"\)/);
  assert.match(loader, /import\("\.\/home-breathe\.js"\)/);
  assert.match(loader, /import\("\.\/tflix-hero\.js\?v=hero-player-reliability-4"\)/);
  assert.match(worker, /vivid-cinema-shell-v\d+/);
  assert.match(worker, /scripts\/home-optional-resources\.js/);
});

test("deferred Home ambient artwork can hydrate from shelves rendered before its module loads", async () => {
  const breathe = await read("scripts/home-breathe.js");
  assert.match(breathe, /vivid:home-trending-ready/);
  assert.match(breathe, /refreshTrending\(\);\s*$/);
});


test("Home skips offscreen shelf rendering and avoids layout reads on every rail scroll", async () => {
  const css = await read("styles/vivid-home.css");
  const source = await read("script.js");
  const wire = source.slice(source.indexOf("function wireRails()"), source.indexOf("function updateRailControls"));
  assert.match(css, /body\[data-vivid-page="home"\].*\.vivid-rails\s*\{[\s\S]*?content-visibility:\s*auto/);
  assert.match(css, /contain-intrinsic-size:\s*auto\s+420px/);
  assert.doesNotMatch(wire, /\.vivid-rail.*addEventListener\(["']scroll/);
  assert.match(source, /requestAnimationFrame\(syncHomeTopbarScroll\)/);
  assert.match(source, /if \(next === homeTopbarScrollState\) return/);
});


test("Privacy Notice discloses the unregistered DPC status and outstanding controller details", async () => {
  const privacy = await read("privacy.html");
  assert.match(privacy, /has not yet been registered with Ghana’s Data Protection Commission/);
  assert.match(privacy, /Sections 27 and 53/);
  assert.match(privacy, /must not process personal data/);
  assert.match(privacy, /creator attribution does not, by itself, establish the legal identity of the data controller/);
  assert.match(privacy, /service or postal address .* have not yet been supplied for publication/);
  assert.doesNotMatch(privacy, /DPC registration number:\s*\\d+/i);
});


test("Home skips expensive global ambient poster blur and duplicate topbar scroll work", async () => {
  const atmosphere = await read("scripts/atmosphere.js");
  const css = await read("styles/vivid-home.css");
  assert.match(atmosphere, /const homeOwnsTopbar = document\.body\?\.dataset\.vividPage === "home"/);
  assert.match(atmosphere, /document\.body\.matches\("\.vivid-title-page, \.vivid-landing, \.vivid-watch-page, \.vivid-cinema-home"\)/);
  assert.match(css, /body\[data-vivid-page="home"\]\.vivid-atmosphere \.vivid-card::after/);
  assert.match(css, /\.vivid-card::after \{[\s\S]*?display: none !important/);
});


test("Home hero stops remote trailer decoding when the billboard leaves the viewport", async () => {
  const hero = await read("scripts/tflix-hero.js");
  assert.match(hero, /let heroVisible = true/);
  assert.match(hero, /if \(!item \|\| document\.hidden \|\| !heroVisible\) return/);
  assert.match(hero, /new IntersectionObserver\(\(entries\) =>/);
  assert.match(hero, /if \(!visible\) \{[\s\S]*?removeHeroVideos\(\)/);
  assert.match(hero, /if \(!document\.hidden\) activateCurrentHero\(\)/);
});


test("shared browser performance profile detects constrained hardware conservatively", async () => {
  const { isLegacyPerformanceDevice } = await import("../scripts/performance-profile.js");
  assert.equal(isLegacyPerformanceDevice({ hardwareConcurrency: 2, deviceMemory: 4 }), true);
  assert.equal(isLegacyPerformanceDevice({ hardwareConcurrency: 2, deviceMemory: 8 }), true);
  assert.equal(isLegacyPerformanceDevice({ hardwareConcurrency: 8, deviceMemory: 4 }), true);
  assert.equal(isLegacyPerformanceDevice({ hardwareConcurrency: 4, deviceMemory: 8 }), false);
  assert.equal(isLegacyPerformanceDevice({ hardwareConcurrency: 0, deviceMemory: 0 }), false);
});

test("shared browser performance profile applies the existing legacy stylesheet once", async () => {
  const { applyPerformanceProfile } = await import("../scripts/performance-profile.js");
  const classes = new Set();
  const links = [];
  const documentRef = {
    documentElement: { classList: { add: value => classes.add(value) } },
    head: { appendChild: link => links.push(link) },
    querySelector: selector => selector === "[data-vivid-performance-styles]"
      ? links.find(link => link.dataset?.vividPerformanceStyles === "true") || null
      : null,
    createElement: tag => ({ tagName: tag.toUpperCase(), dataset: {}, setAttribute(name, value) { this.attributes ||= {}; this.attributes[name] = value; } })
  };
  const navigatorRef = { hardwareConcurrency: 2, deviceMemory: 4 };

  assert.equal(applyPerformanceProfile({ documentRef, navigatorRef }), "legacy");
  assert.equal(applyPerformanceProfile({ documentRef, navigatorRef }), "legacy");
  assert.ok(classes.has("vivid-performance-legacy"));
  assert.equal(links.length, 1);
  assert.equal(links[0].rel, "stylesheet");
  assert.match(links[0].href, /styles\/vivid-performance\.css$/);
});

test("shared browser performance profile leaves capable hardware on the full visual profile", async () => {
  const { applyPerformanceProfile } = await import("../scripts/performance-profile.js");
  const classes = new Set();
  const links = [];
  const documentRef = {
    documentElement: { classList: { add: value => classes.add(value) } },
    head: { appendChild: link => links.push(link) },
    querySelector: () => null,
    createElement: tag => ({ tagName: tag.toUpperCase(), dataset: {} })
  };

  assert.equal(applyPerformanceProfile({
    documentRef,
    navigatorRef: { hardwareConcurrency: 8, deviceMemory: 16 }
  }), "standard");
  assert.equal(classes.has("vivid-performance-legacy"), false);
  assert.equal(links.length, 0);
});


test("legacy rendering profile removes expensive compositing while retaining cinematic surfaces", async () => {
  const css = await read("styles/vivid-performance.css");
  assert.match(css, /body\.vivid-atmosphere::before\s*\{[\s\S]*?animation:\s*none/);
  assert.match(css, /body\.vivid-atmosphere::after\s*\{[\s\S]*?mix-blend-mode:\s*normal/);
  assert.match(css, /body\.vivid-atmosphere \.vivid-ambient-art\s*\{[\s\S]*?display:\s*none/);
  assert.match(css, /body\.vivid-atmosphere \.vivid-card::after,[\s\S]*?display:\s*none/);
  assert.match(css, /backdrop-filter:\s*none/);
  assert.match(css, /box-shadow:\s*0 8px 24px rgba\(0, 0, 0, \.18\)/);
  assert.doesNotMatch(css, /\.vivid-card\s*\{[^}]*display:\s*none/);
});


test("Home poster rails delegate card interactions once instead of binding handlers per card", async () => {
  const source = await read("script.js");
  assert.match(source, /const wiredCardContainers = new WeakSet\(\)/);
  assert.match(source, /function openHomeCard\(card\)/);
  const wire = source.slice(source.indexOf("function wireCards(container)"), source.indexOf("async function renderTonightPick"));
  assert.match(wire, /container\.addEventListener\("click"/);
  assert.match(wire, /container\.addEventListener\("keydown"/);
  assert.match(wire, /wiredCardContainers\.has\(container\)/);
  assert.doesNotMatch(wire, /querySelectorAll\("\.vivid-card"\)/);
  assert.doesNotMatch(wire, /c\.addEventListener/);
  assert.match(wire, /data-coming-reminder/);
  assert.match(wire, /openHomeCard\(card\)/);
});


test("dynamic Home starts after DOMContentLoaded and recovers catalogue failures automatically", async () => {
  const source = await read("script.js");
  const shell = await read("scripts/app-shell.js");
  assert.ok(shell.includes('import("../script.js?v=home-adult-gate-3")'));
  assert.ok(source.includes("function startHomeExperience()"));
  assert.ok(source.includes('if(document.readyState==="loading")'));
  assert.ok(source.includes("startHomeExperience();"));
  assert.ok(source.includes("window.__vividHomeExperienceStarted===true"));
  assert.ok(source.includes("scheduleSectionRecovery(key)"));
  assert.ok(source.includes('window.addEventListener("online"'));
  assert.ok(!source.includes("data-retry-section"));
});


test("PWA stylesheet reuses an existing page link and shared pages do not duplicate audit CSS", async () => {
  const pwa = await read("scripts/pwa.js");
  assert.ok(pwa.includes('link[rel="stylesheet"][href]'));
  assert.ok(pwa.includes('pathname.endsWith("/styles/vivid-pwa.css")'));
  for (const page of ["discover.html", "collection.html"]) {
    const html = await read(page);
    assert.equal(html.split("vivid-audit-fixes.css").length - 1, 1, page + " should load audit-fixes CSS once");
  }
});


test("navigation remains native and uses progressive CSS view transitions without click delays", async () => {
  const atmosphere = await read("scripts/atmosphere.js");
  const premium = await read("styles/vivid-premium-experience.css");
  const css = await read("styles/vivid-atmosphere.css");
  assert.ok(!atmosphere.includes("setupPageTransitions"));
  assert.ok(!atmosphere.includes("location.href=url.href"));
  assert.ok(premium.includes("@view-transition"));
  assert.match(css, /\.vivid-page-transition\s*\{\s*display:\s*none\s*\}/, "legacy page-transition effects stay disabled; native navigation remains in control");
});


test("root HTML pages do not include the same stylesheet URL more than once", async () => {
  const pages = (await readdir(root)).filter(name => name.endsWith(".html"));
  for (const page of pages) {
    const html = await read(page);
    const seen = new Set();
    for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
      const rel = tag.match(/\brel=["']([^"']+)["']/i)?.[1] || "";
      const href = tag.match(/\bhref=["']([^"']+)["']/i)?.[1] || "";
      if (!href || !rel.toLowerCase().split(/\s+/).includes("stylesheet")) continue;
      const url = new URL(href, "https://vivid.test/" + page).href;
      assert.ok(!seen.has(url), page + " includes duplicate stylesheet " + url);
      seen.add(url);
    }
  }
});


test("ordinary Watch visits do not load the optional Watch Room runtime", async () => {
  const watch = await read("scripts/watch.js");
  const page = await read("watch.html");
  assert.ok(watch.includes("if (hasWatchRoomSession) await loadWatchRoomRuntime();"));
  assert.ok(!watch.includes("scheduleWatchRoomRuntime"));
  assert.ok(!watch.includes("!hasWatchRoomSession && parentalPolicyAllowed"));
  assert.ok(!page.includes('src="scripts/watch-room-playback.js"'));
});


test("ambient artwork stops rescanning the full page after its collage is ready", async () => {
  const atmosphere = await read("scripts/atmosphere.js");
  const start = atmosphere.indexOf("function setupAmbientArtwork()");
  const end = atmosphere.indexOf("setupAmbientArtwork();", start);
  const ambient = atmosphere.slice(start, end);
  assert.ok(ambient.indexOf("if(host?.dataset.ready)") < ambient.indexOf("new Set(sources())"));
  assert.ok(ambient.includes("observer?.disconnect()"));
});


test("reveal observers are skipped for Home/reduced-motion and batch dynamic DOM scans", async () => {
  const atmosphere = await read("scripts/atmosphere.js");
  assert.ok(atmosphere.includes('!legacyPerformance && !reduceMotion && !document.body.matches(".vivid-cinema-home")'));
  assert.ok(atmosphere.includes("const pendingRevealRoots=new Set()"));
  assert.ok(atmosphere.includes("revealFrame=requestAnimationFrame"));
});


test("liquid-glass animations respect the user's reduced-motion preference", async () => {
  const css = await read("styles/vivid-liquid-glass.css");
  assert.ok(css.includes("@media (prefers-reduced-motion: reduce)"));
  assert.ok(css.includes("animation: none !important"));
  assert.ok(css.includes("animation-duration: .01ms !important"));
});;


test("shared app-shell styles ship as one ordered bundle instead of seven stylesheet requests", async () => {
  const appShell = await read("scripts/app-shell.js");
  const bundle = await read("styles/vivid-app-shell.css");
  const sources = [
    "styles/tokens.css",
    "styles/typography.css",
    "styles/spacing.css",
    "styles/motion.css",
    "styles/theme.css",
    "styles/vivid-media-layout.css",
    "styles/vivid-premium-experience.css"
  ];
  let cursor = 0;
  for (const path of sources) {
    const source = (await read(path)).trim();
    const position = bundle.indexOf(source, cursor);
    assert.ok(position >= cursor, path + " must remain in the original cascade order");
    cursor = position + source.length;
  }
  assert.ok(appShell.includes("./styles/vivid-app-shell.css?v=22"));
  assert.ok(!appShell.includes("./styles/vivid-media-layout.css?v=1"));
  assert.ok(!appShell.includes("./styles/vivid-premium-experience.css?v=3"));
});


test("ordinary catalogue navigation skips the full household profile-list request", async () => {
  const shell = await read("scripts/app-shell.js");
  assert.match(shell, /const needsProfileSummary = claimedKids \|\|[\s\S]*my-downloads\.html[\s\S]*account\.html[\s\S]*parent-controls\.html/);
  assert.match(shell, /const hasPinClaim = typeof tokenResult\.claims\.profileHasPin === "boolean"/);
  assert.match(shell, /hasPin: hasPinClaim \? tokenResult\.claims\.profileHasPin : false/);
  assert.match(shell, /!hasPinClaim/);
  assert.match(shell, /if \(needsProfileSummary\) \{[\s\S]*await listProfileSummaries\(activeUser\)/);
  assert.match(shell, /if \(activeProfile\.hasPin\) \{[\s\S]*await validateProfileSession\(user, activeId\)/);
});

test("Home starts auth/profile gate restoration immediately instead of waiting for idle", async () => {
  const shell = await read("scripts/app-shell.js");
  const start = shell.indexOf("function initAppShell()");
  const end = shell.indexOf("export { initAppShell", start);
  const init = shell.slice(start, end);
  const authStart = init.indexOf("if (isHomePage) syncAccountNavigation()");
  const firstFrame = init.indexOf("requestAnimationFrame(() =>");
  assert.ok(authStart >= 0 && authStart < firstFrame);
  assert.ok(init.includes("if (!isHomePage) scheduleIdle(() => { syncAccountNavigation(); }, 1200)"));
});


test("Phase 5 diagnostics are opt-in, local-only, and avoid collecting page content or URLs", async () => {
  const shell = await read("scripts/app-shell.js");
  const diagnostics = await read("scripts/performance-diagnostics.js");
  assert.match(shell, /new URLSearchParams\(location\.search\)\.get\("vividPerf"\) === "1"/);
  assert.match(shell, /import\("\.\/performance-diagnostics\.js"\)/);
  assert.match(diagnostics, /first-contentful-paint/);
  assert.match(diagnostics, /largest-contentful-paint/);
  assert.match(diagnostics, /longtask/);
  assert.match(diagnostics, /transferBytes/);
  assert.match(diagnostics, /usedJSHeapSize/);
  assert.match(diagnostics, /pagehide/);
  assert.match(diagnostics, /reported\) return/);
  assert.doesNotMatch(diagnostics, /location\.href|document\.title|innerText|textContent|fetch\(|sendBeacon/);
});


test("title first paint overlaps profile-policy readiness with metadata and prioritizes artwork", async () => {
  const title = await read("scripts/title.js");
  const policy = (await read("scripts/parental-controls.js")).replace(/\r\n/g, "\n");
  const page = await read("title.html");
  assert.ok(policy.includes("export async function prepareTitlePolicy()"));
  assert.ok(policy.includes("await waitForProfileGate();\n  await getActiveProfile();"));
  assert.ok(title.includes("const [basic] = await Promise.all(["));
  assert.ok(title.indexOf("prepareTitlePolicy()") > title.indexOf("const [basic] = await Promise.all(["));
  assert.ok(title.includes("preloadTitleArtwork(backdropUrl)"));
  assert.ok(title.includes('fetchpriority="high" decoding="async"'));
  assert.ok(page.includes('rel="modulepreload" href="scripts/title.js?v=title-fast-path-1"'));
});

test("title pages skip the redundant ambient poster collage", async () => {
  const atmosphere = await read("scripts/atmosphere.js");
  assert.ok(atmosphere.includes('document.body.matches(".vivid-title-page, .vivid-landing, .vivid-watch-page, .vivid-cinema-home")'));
});


test("opt-in performance diagnostics capture Core Web Vitals without collecting user content", async () => {
  const diagnostics = await read("scripts/performance-diagnostics.js");
  assert.match(diagnostics, /largest-contentful-paint/);
  assert.match(diagnostics, /layout-shift/);
  assert.match(diagnostics, /hadRecentInput/);
  assert.match(diagnostics, /cumulativeLayoutShift/);
  assert.match(diagnostics, /interactionId/);
  assert.match(diagnostics, /durationThreshold: 16/);
  assert.match(diagnostics, /interactionToNextPaint/);
  assert.match(diagnostics, /Math\.ceil\(interactions\.length \* 0\.98\)/);
  assert.doesNotMatch(diagnostics, /location\.href|document\.title|innerText|textContent|fetch\(|sendBeacon/);
});


test("constrained Windows devices keep scrolling responsive without per-poster GPU promotion", async () => {
  const css = await read("styles/vivid-title-download-premium.css");
  const profile = await read("styles/vivid-performance.css");
  const viewport = await read("styles/vivid-viewport.css");
  assert.ok(css.includes("html.vivid-performance-legacy .vivid-title-download-modal"));
  assert.ok(css.includes("backdrop-filter: none !important"));
  assert.ok(profile.includes("overscroll-behavior-y:auto!important"));
  assert.ok(profile.includes("content-visibility:auto"));
  assert.ok(!profile.includes(".vivid-card,.vivid-rail-item"));
  assert.ok(viewport.includes("touch-action:pan-x pan-y"));
  assert.ok(!viewport.includes("will-change:scroll-position"));
  assert.ok(!viewport.includes("translateZ(0)!important"));
  assert.ok(viewport.includes("scroll-snap-type:x proximity"));
});

test("Windows desktop scroll policy restores document scrolling and respects active overlays", async () => {
  const preload = await read("desktop/preload.cjs");
  assert.ok(preload.includes("not(.vivid-search-open)"));
  assert.ok(preload.includes("position: static !important"));
  assert.ok(preload.includes(":has(body.vivid-modal-open)"));
  assert.ok(preload.includes("touch-action: pan-x pan-y !important"));
});

test("Windows bundled assets are cached between page navigations and invalidated on app version changes", async () => {
  const main = await read("desktop/main.cjs");
  assert.ok(main.includes("private, max-age=2592000, immutable"));
  assert.ok(main.includes('Cache-Control": isHtml ? "no-cache"'));
  assert.ok(main.includes("refreshDesktopAssetCacheForVersion"));
  assert.ok(main.includes("session.defaultSession.clearCache()"));
});

test("Watch recommendations wait until the viewer approaches their section", async () => {
  const source = await read("scripts/watch.js");
  assert.match(source, /function scheduleWatchRecommendations\(params\)/);
  assert.match(source, /new IntersectionObserver\([\s\S]*?rootMargin: "700px 0px"/);
  assert.match(source, /scheduleWatchRecommendations\(currentParams\)/);
  assert.doesNotMatch(source, /void loadWatchRecommendations\(currentParams\)/);
  assert.match(source, /watchRecommendationsObserver\?\.disconnect\(\)/);
});

test("Watch title poster is prioritized as the page's primary artwork", async () => {
  const source = await read("scripts/watch.js");
  assert.match(source, /poster" loading="eager" fetchpriority="high" decoding="async"/);
});

test("Watch page preconnects to the configured primary BingeAPI player", async () => {
  const page = await read("watch.html");
  const urls = await read("scripts/playback/playback-urls.js");
  assert.match(urls, /return "https:\/\/bingeapi\.st"/);
  assert.match(page, /<link rel="preconnect" href="https:\/\/bingeapi\.st" crossorigin/);
});

test("ordinary Watch visits do not schedule the optional Watch Room runtime", async () => {
  const source = await read("scripts/watch.js");
  assert.match(source, /if \(hasWatchRoomSession\) await loadWatchRoomRuntime\(\)/);
  assert.doesNotMatch(source, /scheduleWatchRoomRuntime/);
  assert.doesNotMatch(source, /requestIdleCallback\(load, \{ timeout: 2200 \}\)/);
});

test("Windows download restoration avoids synchronous filesystem work on the main process", async () => {
  const source = await read("desktop/download-engine.cjs");
  const start = source.indexOf("async restore()");
  const end = source.indexOf("\n  enqueueDownload(job)", start);
  const restore = source.slice(start, end);
  assert.match(restore, /await fsp\.mkdir\(/);
  assert.match(restore, /await fsp\.access\(/);
  assert.doesNotMatch(restore, /fs\.(?:mkdirSync|existsSync)\(/);
});

test("Windows shows its local splash while server and asset setup complete", async () => {
  const main = await read("desktop/main.cjs");
  const createStart = main.indexOf("function createWindow()");
  const createEnd = main.indexOf("\n}\n\nif (hasSingleInstanceLock)", createStart);
  const create = main.slice(createStart, createEnd);
  const startupStart = main.indexOf("app.whenReady()");
  const startupEnd = main.indexOf('app.on("window-all-closed"', startupStart);
  const startup = main.slice(startupStart, startupEnd);
  assert.match(create, /win\.once\("ready-to-show"[\s\S]*?win\.show\(\);[\s\S]*?windowShown = true;[\s\S]*?loadInitialAppPage\(\)/);
  assert.match(create, /if \(initialLoadStarted \|\| !windowShown \|\| !desktopServicesReady \|\| win\.isDestroyed\(\) \|\| !localOrigin\) return/);
  assert.match(create, /return \{ loadInitialAppPage \}/);
  assert.ok(startup.indexOf("const initialWindow = createWindow()") < startup.indexOf("await Promise.all("));
  assert.ok(startup.indexOf("initialWindow.loadInitialAppPage()") > startup.indexOf("configureOfflineMediaProtocol()"));
  assert.ok(startup.indexOf("desktopServicesReady = true") < startup.indexOf("initialWindow.loadInitialAppPage()"));
});

test("Windows startup runs independent cache refresh and local-server setup concurrently", async () => {
  const main = await read("desktop/main.cjs");
  const readyStart = main.indexOf("app.whenReady()");
  const readyEnd = main.indexOf('app.on("window-all-closed"', readyStart);
  const ready = main.slice(readyStart, readyEnd);
  const startup = ready.slice(ready.indexOf("try {"), ready.indexOf("} catch (error)"));
  assert.match(startup, /await Promise\.all\(\[/);
  assert.match(startup, /refreshDesktopAssetCacheForVersion\(\)\.then\(\(\) => markStartup\("asset-cache-ready"\)\)/);
  assert.match(startup, /startLocalServer\(\)/);
  assert.ok(startup.indexOf("refreshDesktopAssetCacheForVersion()") < startup.indexOf("startLocalServer()"));
  assert.ok(startup.includes('markStartup("local-server-ready")'));
});


test("Watch does not present an iframe document load as confirmed playback", async () => {
  const watch = await read("scripts/watch.js");
  const handler = watch.slice(watch.indexOf('player.addEventListener("load"'), watch.indexOf('player.addEventListener("error"', watch.indexOf('player.addEventListener("load"')));
  assert.match(handler, /iframe load confirms only that the provider page arrived/);
  assert.match(handler, /Waiting for playback confirmation/);
  assert.match(handler, /status\.hidden = false/);
  assert.doesNotMatch(handler, /status\.hidden = true/);
  const binge = watch.slice(watch.indexOf('if (isBingeApi && activeSource === "bingeapi"'), watch.indexOf("const progress = eventName ==="));
  assert.match(binge, /\["play", "time", "seek"\]\.includes\(eventName\)/);
  assert.match(binge, /eventName === "serverchange"/);
  assert.match(binge, /Waiting for playback confirmation/);
  assert.doesNotMatch(handler, /primaryHealthy = true/);
});

test("Native MPV frame stepping is available through the existing offline controls", async () => {
  const mpv = await read("desktop/mpv-player-prototype.cjs");
  const main = await read("desktop/main.cjs");
  const offline = await read("scripts/downloads/desktop-offline.js");
  assert.match(mpv, /frameStep:\s*\(\) => request\("frame-step"\)/);
  assert.match(mpv, /frameBackStep:\s*\(\) => request\("frame-back-step"\)/);
  assert.match(main, /case "frame-step": return nativePlayer\.frameStep\(\)/);
  assert.match(main, /case "frame-back-step": return nativePlayer\.frameBackStep\(\)/);
  assert.match(offline, /if\(nativePlayerActive\)\{\s*void runNativePlayerCommand\(direction<0\?"frame-back-step":"frame-step"\)/);
  assert.match(offline, /byId\("offline-frame-back"\)\.disabled=false/);
  assert.match(offline, /byId\("offline-frame-forward"\)\.disabled=false/);
});

test("Native MPV exposes its available audio and subtitle tracks in Offline controls", async () => {
  const offline = await read("scripts/downloads/desktop-offline.js");
  assert.match(offline, /function refreshNativePlayerTracks\(\)/);
  assert.match(offline, /tracks\.filter\(track=>track\?\.type==="audio"\)/);
  assert.match(offline, /tracks\.filter\(track=>track\?\.type==="sub"\)/);
  assert.match(offline, /runNativePlayerCommand\("audio-track",Number\(event\.target\.value\)\)/);
  assert.match(offline, /runNativePlayerCommand\("subtitle-track",Number\(event\.target\.value\)<0\?null:Number\(event\.target\.value\)\)/);
  assert.match(offline, /else if\(payload\.name==="track-list"\)nativePlayerSnapshot\.tracks=Array\.isArray\(payload\.value\)\?payload\.value:\[\]/);
  assert.match(offline, /if\(nativePlayerActive\)syncPlayerControls\(\)/);
  assert.match(offline, /subtitleSelect\.value=selectedSubtitle\?String\(selectedSubtitle\.id\):"-1"/);
});

test("Watch keeps fallback action visible and does not mistake server selection for playback", async () => {
  const watch = await read("scripts/watch.js");
  const prompt = watch.slice(watch.indexOf("function showFallbackPrompt"), watch.indexOf("function updateSourceLabel"));
  assert.match(prompt, /Keep the recovery action available until playback succeeds/);
  assert.doesNotMatch(prompt, /fallbackPromptDismissTimer = window\.setTimeout/);
  const binge = watch.slice(watch.indexOf('if (isBingeApi && activeSource === "bingeapi"'), watch.indexOf("const progress = eventName ==="));
  assert.match(binge, /\["play", "time", "seek"\]\.includes\(eventName\)/);
  assert.match(binge, /eventName === "serverchange"/);
  assert.match(binge, /Waiting for playback confirmation/);
  assert.doesNotMatch(binge, /\["play", "time", "seek", "duration", "serverchange"\]\.includes/);
});
test("Home defers release-alert and push-notification services until idle or explicit use", async () => {
  const source = await read("script.js");
  assert.doesNotMatch(source, /^import .* from ["']\.\/scripts\/(?:release-alerts|push-notifications)\.js["'];/m);
  assert.match(source, /function loadReleaseAlertsModule\(\)/);
  assert.match(source, /function loadPushNotificationsModule\(\)/);
  assert.match(source, /scheduleOptionalReleaseCenterRefresh\(\)/);
  assert.match(source, /requestIdleCallback\(refresh,\{timeout:4000\}\)/);
  assert.match(source, /loadPushNotificationsModule\(\)\.then\(push=>push\.ensureCinemaPush\(\)\)/);
  assert.match(source, /await loadReleaseCenterModules\(\)/);
});


test("ambient artwork rotation pauses in hidden tabs and restarts on return", async () => {
  const source = await read("scripts/atmosphere.js");
  const rotation = source.slice(source.indexOf("const stopRotation"), source.indexOf("observer?.disconnect();", source.indexOf("const stopRotation")));
  assert.match(rotation, /document\.visibilityState === "hidden"/);
  assert.match(rotation, /window\.clearInterval\(rotationTimer\)/);
  assert.match(rotation, /document\.addEventListener\("visibilitychange", syncRotation\)/);
  assert.match(rotation, /window\.addEventListener\("pagehide", stopRotation\)/);
  assert.match(rotation, /window\.addEventListener\("pageshow", syncRotation\)/);
});


test("third-party icon stylesheets are activated only after the first document paint", async () => {
  const appShell = await read("scripts/app-shell.js");
  assert.match(appShell, /requestAnimationFrame\(\(\) => \{\s*document\.querySelectorAll\('link\[rel="preload"\]\[as="style"\]\[data-vivid-deferred-stylesheet\]'\)/);
  assert.match(appShell, /link\.rel = "stylesheet"/);
  assert.match(appShell, /link\.removeAttribute\("fetchpriority"\)/);
  for (const page of ["watch.html","title.html","discover.html","search.html","library.html","person.html","live.html","collection.html","for-you.html","profiles.html","account.html","african-stories.html","help.html","about.html","contact.html","cookies.html","accessibility.html","terms.html","privacy.html","achievements.html","parent-controls.html"]) {
    const html = await read(page);
    assert.match(html, /rel="preload" as="style" fetchpriority="low" href="https:\/\/cdn\.jsdelivr\.net\/npm\/bootstrap-icons@1\.9\.1\/font\/bootstrap-icons\.css" data-vivid-deferred-stylesheet/);
    assert.match(html, /<noscript><link rel="stylesheet" href="https:\/\/cdn\.jsdelivr\.net\/npm\/bootstrap-icons@1\.9\.1\/font\/bootstrap-icons\.css"><\/noscript>/);
    const executableMarkup = html.replace(/<noscript>[\s\S]*?<\/noscript>/g, "");
    assert.doesNotMatch(executableMarkup, /<link rel="stylesheet" href="https:\/\/cdn\.jsdelivr\.net\/npm\/bootstrap-icons@1\.9\.1\/font\/bootstrap-icons\.css">/);
  }
});


test("ordinary Watch routes do not load the Watch Room player layout module", async () => {
  const watch = await read("scripts/watch.js");
  assert.doesNotMatch(watch, /^import \{ mountWatchRoomPlayerLayout \} from/m);
  assert.match(watch, /const watchRoomPlayerLayoutModulePromise = isWatchRoomCinemaMode\s*\? import\("\.\/watch-room-player-layout\.js"\)/);
  assert.match(watch, /if \(isWatchRoomCinemaMode\) await watchRoomPlayerLayoutModulePromise/);
  assert.match(watch, /if \(typeof mountWatchRoomPlayerLayout === "function"\) roomPlayerLayout = mountWatchRoomPlayerLayout/);
});
