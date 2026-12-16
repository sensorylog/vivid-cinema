import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tmdb, clearTmdbCache } from "../scripts/tmdb.js";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

test("TFLIX-style trending billboard is restored above the unchanged featured-card strip", () => {
  const home = read("../home.html");
  const sw = read("../service-worker.js");
  assert.doesNotMatch(home, /vivid-qr-share|QR code to visit Vivid Cinema|Scan to visit Vivid Cinema/i, "home no longer exposes the QR scan-to-visit feature");
  assert.match(home, /<section id="hero" class="hero-fallback" aria-label="Trending today"/);
  assert.match(home, /<div class="vivid-feature-strip">/);
  assert.match(home, /class="vivid-download-promo"/, "the full app homepage has a visible downloads CTA");
  assert.ok(home.includes('class="vivid-download-promo-link" href="downloads.html"'));
  assert.ok(read("../styles/vivid-home.css").includes("@media(max-width:640px){.vivid-download-promo"), "download CTA is styled responsively for mobile");
  assert.match(home, /<div class="vivid-feature-track" id="feature-track" aria-label="Featured titles carousel"><\/div>/);
  assert.ok(home.indexOf('<section id="hero"') < home.indexOf('<div class="vivid-feature-strip">'));
  const homeCss = read("../styles/vivid-home.css");
  const stripCss = homeCss.slice(homeCss.indexOf("/* Featured titles sit immediately after"), homeCss.indexOf("/* Home catalogue:"));
  assert.match(stripCss, /margin:0 auto!important/);
  assert.doesNotMatch(stripCss, /margin:-\d+px/, "featured strip must not overlap the hero");
  assert.match(home, /vivid-tflix-hero\.css\?v=hero-native-player-2/);
  assert.match(home, /vivid-home-cinematic-2026\.css\?v=2/);
  assert.match(home, /vivid-hero-immersive\.css\?v=immersive-hero-1/);
  const immersiveCss = stripComments(read("../styles/vivid-hero-immersive.css"));
  assert.match(immersiveCss, /height: clamp\(560px, calc\(100svh - 64px\), 1080px\)/);
  assert.match(immersiveCss, /background-size: cover/);
  assert.match(immersiveCss, /perspective: 1400px/);
  assert.match(immersiveCss, /vividImmersiveArtwork/);
  assert.match(immersiveCss, /prefers-reduced-motion: reduce/);
  assert.match(sw, /\.\/scripts\/tflix-hero\.js\?v=hero-player-reliability-4/);
  assert.match(home, /vivid-viewport\.css\?v=horizontal-clip-2/);
  assert.match(read("../styles/vivid-viewport.css"), /overflow-x:\s*clip/);
  assert.match(read("../styles/vivid-desktop.css"), /html,body\{overflow-x:clip\}/);
  const sidebarCss = read("../styles/vivid-sidebar-layout.css");
  assert.match(sidebarCss, /--vivid-sidebar-width:76px/);
  assert.match(sidebarCss, /-webkit-backdrop-filter:none!important/);
  const cinematicHomeCss = stripComments(read("../styles/vivid-home-cinematic-2026.css"));
  assert.match(cinematicHomeCss, /vivid-feature-card img[\s\S]*?object-fit:\s*cover/);
  assert.match(cinematicHomeCss, /vivid-feature-card-scrim/);
  assert.match(cinematicHomeCss, /background-position:\s*64% 38%/);
  assert.match(read("../script.js"), /getImageUrl\(item\.backdrop_path\|\|item\.poster_path,\s*"w780"\)/, "feature shelf artwork uses a sharper source than the old w342 thumbnail");
  assert.match(read("../script.js"), /const imageSize=isContinue\?"w780":"w500"/, "Home poster cards use a sharper source on high-density displays");
  assert.match(read("../scripts/app-shell.js"), /import\("\.\/home-optional-resources\.js"\)/);
  assert.ok(read("../scripts/home-optional-resources.js").includes('import("./tflix-hero.js?v=hero-player-reliability-4")'));
  assert.match(home, /fonts\.googleapis\.com/);

  const heroCss = read("../styles/vivid-tflix-hero.css");
  assert.match(heroCss, /--bg:\s*var\(--vivid-site-ink,\s*#07090d\)/);
  assert.match(heroCss, /--accent:\s*#f5f7fa/);
  assert.match(heroCss, /--accent-h:\s*#fff/);
  assert.doesNotMatch(heroCss, /#e50914|#ff222e|rgba\(229,\s*9,\s*20/i, "hero must keep Vivid's neutral palette");
  assert.match(heroCss, /env\(safe-area-inset-top, 0px\)/, "header must respect the iPhone notch/Dynamic Island safe area");
  assert.match(heroCss, /env\(safe-area-inset-bottom, 0px\)/, "hero actions must sit above the home indicator");
  assert.match(heroCss, /height: clamp\(520px, 74svh, 680px\)/, "mobile hero uses the small viewport-aware height");
  assert.match(heroCss, /transition: opacity 1\.1s/, "hero artwork cross-fades between titles");
  assert.match(heroCss, /animation: heroZoom 18s ease-out forwards/, "active hero artwork slowly zooms in");
  assert.ok(heroCss.includes("to { transform: scale(1.035); }"), "hero artwork uses a restrained push-in to avoid cropping faces");
  assert.doesNotMatch(heroCss, /margin-bottom:\s*-8vh/, "hero must not overlap the following content");

  const desktopCss = read("../styles/vivid-desktop.css");
  assert.doesNotMatch(desktopCss, /\.vivid-feature-strip\s*\{[^}]*margin:\s*-\d+px/is, "desktop featured strip must never overlap the hero");
  const parsedDesktopCss = stripComments(desktopCss);
  assert.match(parsedDesktopCss, /\.vivid-cinema-home\s+#hero\s*\{/, "desktop hero sizing must remain active outside comments");
  assert.match(parsedDesktopCss, /height:\s*min\(820px,\s*88vh\)/, "desktop hero includes a viewport-height fallback for Safari");

  const shellCss = read("../styles/vivid-shell.css");
  assert.match(shellCss, /var\(--vivid-safe-left,0px\)/, "shared header includes left safe-area inset");
  assert.match(shellCss, /var\(--vivid-safe-right,0px\)/, "shared header includes right safe-area inset");
  assert.match(heroCss, /vivid-topbar \.vivid-nav-action[\s\S]*?display: inline-flex !important/, "mobile sign-in remains a readable text action instead of a clipped icon box");

  const watchPolish = read("../styles/vivid-watch-polish.css");
  assert.match(watchPolish, /orientation:\s*landscape\) and \(min-height:\s*521px\)/, "landscape playback is height-aware on desktop");
  assert.match(watchPolish, /177\.78dvh - 284px/, "desktop player width accounts for its header and footer");
  assert.match(watchPolish, /177\.78dvh - 200px/, "short landscape player fits its controls and safe frame");
  assert.match(watchPolish, /aspect-ratio:\s*16\s*\/\s*9/, "player preserves a 16:9 frame");
  assert.match(read("../watch.html"), /vivid-watch-polish\.css\?v=cinema-watch-1/, "watch page uses the current responsive playback styles");

  for (const path of [
    "../styles/vivid-cinematic.css",
    "../styles/vivid-atmosphere.css",
    "../styles/vivid-viewport.css",
    "../styles/vivid-home.css",
    "../styles/vivid-home-breathe.css",
    "../styles/vivid-desktop.css",
    "../styles/vivid-audit-fixes.css",
    "../styles/vivid-liquid-glass.css",
    "../styles/vivid-media-layout.css"
  ]) {
    const css = stripComments(read(path));
    assert.doesNotMatch(css, /\.vivid-hero(?:-[a-z0-9_-]+)?|#hero-(?:video|fallback|title|meta|copy|watch|more|prev|next|sound|pause)/i, path);
  }
});

test("TFLIX-style hero uses high-resolution TMDB artwork, plays listed trailers, and routes to Vivid title details", () => {
  const js = read("../scripts/tflix-hero.js");
  const heroCss = read("../styles/vivid-tflix-hero.css");
  assert.match(js, /tmdbApi\.trending\("all",\s*"day",\s*1,\s*\{ timeoutMs: HERO_REQUEST_TIMEOUT_MS \}\)/);
  assert.match(js, /HERO_BACKDROP_SIZE\s*=\s*\(\)\s*=>\s*window\.matchMedia\("\(max-width: 767px\)"\)\.matches\s*\?\s*"w780"\s*:\s*\(window\.matchMedia\("\(min-width: 1920px\)"\)\.matches\s*\|\|\s*\(window\.matchMedia\("\(min-width: 1440px\)"\)\.matches\s*&&\s*window\.devicePixelRatio\s*>=\s*1\.5\)\)\s*\?\s*"original"\s*:\s*"w1280"/);
  assert.match(js, /backdrop\.dataset\.backdropPath\s*=\s*item\.backdrop_path/);
  assert.match(js, /getImageUrl\(path,\s*HERO_BACKDROP_SIZE\(\)\)/, "only the active slide loads full-resolution artwork");
  assert.match(js, /activeBackdrop\.dataset\.artworkLoaded/, "each slide assigns its artwork only once");
  assert.match(js, /getImageUrl\(items\[0\]\.backdrop_path,\s*HERO_BACKDROP_SIZE\(\)\)/, "the first hero still receives a high-priority preload");
  assert.match(js, /getMediaUrl\(item\)/);
  assert.match(js, /TRAILER_WINDOW_MS = 20000/, "each trailer gets a 20-second viewing window");
  assert.match(js, /start: 5/, "trailers start a few seconds into the video");
  assert.match(js, /end: 25/, "the YouTube clip window ends 20 seconds after its start offset");
  assert.match(js, /new YT\.Player\(playerMount/, "the official API receives a mount element instead of a blank iframe");
  assert.match(js, /event\.target\.seekTo\(5, true\)/, "the player seeks to the five-second offset before playback");
  assert.match(js, /aria-hidden", "true"/);
  assert.match(js, /\.inert = true/);
  assert.match(js, /tmdbApi\.trending\("movie", "day", 1, \{ timeoutMs: HERO_REQUEST_TIMEOUT_MS \}\)/, "a bounded fallback feed is available");
  assert.doesNotMatch(js, /cache:\s*false/, "hero trending requests should use the shared TMDB cache");
  assert.match(js, /slide\.inert = index !== 0/);
  assert.match(js, /window\.vividCinemaSelectHero = selectHeroItem/);
  assert.match(js, /new CustomEvent\("vivid:hero-change"/);
  assert.match(js, /trending_rank/);
  assert.match(js, /Featured on Vivid/);

  const api = read("../scripts/tmdb.js");
  assert.match(api, /trending: \(mediaType = "all", timeWindow = "week", page = 1, options = \{\}\) => tmdb\("trending\/" \+ mediaType \+ "\/" \+ timeWindow, \{ page \}, options\)/);
  assert.match(js, /youtube-nocookie\.com/, "the player uses YouTube's privacy-enhanced host");
  assert.match(js, /controls:\s*1/, "the official YouTube controls remain available");
  assert.match(js, /fs:\s*1/, "the official fullscreen control remains available");
  assert.match(js, /loadYouTubeIframeApi/, "the official IFrame API observes playback state");
  assert.match(js, /YT\.PlayerState\.PLAYING/, "the trailer is revealed only after playback actually starts");
  assert.match(js, /onAutoplayBlocked/, "blocked autoplay falls back to artwork");
  assert.match(js, /onError:/, "player errors fall back to artwork");
  assert.doesNotMatch(js, /controls:\s*0|disablekb|modestbranding/, "the hero keeps native player features and branding");
  assert.doesNotMatch(js, /iframe\.addEventListener\("load"/, "iframe load is not mistaken for actual playback");
  assert.match(js, /hero-trailer-layer/, "trailer playback stays inside the hero layer");
  assert.match(js, /hero-trailer-active/, "hero copy is removed while the native player is visible");
  assert.match(heroCss, /aspect-ratio:\s*16\s*\/\s*9/, "trailer player preserves its native 16:9 frame");
  assert.match(heroCss, /pointer-events:\s*auto/, "the native player remains interactive");
   assert.match(heroCss, /\.hero-trailer-frame\s*\{[^}]*width:\s*100%[^}]*height:\s*100%/s, "trailer iframe fills the exact hero artwork bounds");
   assert.match(heroCss, /\.hero-trailer-layer\s*\{[^}]*width:\s*100%[^}]*height:\s*100%/s, "trailer layer matches the artwork stage dimensions");

  assert.match(heroCss, /hero-trailer-playing \.hero-dots/, "carousel controls never cover the YouTube player");

  const homeScript = read("../script.js");
  assert.match(homeScript, /function renderFeatureStrip\(\)/);
  assert.match(homeScript, /function initFeatureStrip\(items=\[\]\)/);
  assert.match(homeScript, /getImageUrl\(item\.backdrop_path\|\|item\.poster_path,\s*"w780"\)/, "feature shelf images use a sharper responsive source");
  assert.match(homeScript, /vivid:home-trending-ready/);
  assert.match(homeScript, /window\.vividCinemaSelectHero/);
  assert.match(homeScript, /addEventListener\("vivid:hero-change"/);
});
test("service worker shell cache includes the new hero assets", () => {
  const sw = read("../service-worker.js");
  const home = read("../home.html");
  assert.match(sw, /const CACHE_NAME = "vivid-cinema-shell-v\d+";/);
  assert.match(sw, /\.\/styles\/vivid-tflix-hero\.css/);
  assert.match(sw, /\.\/styles\/vivid-tflix-hero\.css\?v=hero-native-player-2/);
  assert.match(home, /vivid-tflix-hero\.css\?v=hero-native-player-2/);
  assert.match(sw, /vivid-home-cinematic-2026\.css\?v=2/);
  assert.match(home, /vivid-apple-tv-mobile\.css\?v=apple-tv-mobile-2/);
  assert.match(sw, /\.\/styles\/vivid-apple-tv-mobile\.css\?v=apple-tv-mobile-2/);
  const mobileCss = stripComments(read("../styles/vivid-apple-tv-mobile.css"));
  assert.match(mobileCss, /max-width: 640px/);
  assert.match(mobileCss, /scroll-snap-type: x proximity/);
  assert.match(mobileCss, /safe-area-inset-bottom, 0px/);
  assert.match(mobileCss, /prefers-reduced-motion: reduce/);
});


test("mobile Home v2 has an immersive billboard and connected full-bleed shelves", () => {
  const mobileCss = stripComments(read("../styles/vivid-apple-tv-mobile.css"));
  assert.match(mobileCss, /height: clamp\(610px, 82svh, 790px\) !important/);
  assert.match(mobileCss, /margin: -100px 0 0 !important/);
  assert.match(mobileCss, /backdrop-filter: blur\(22px\)/);
  assert.match(mobileCss, /linear-gradient\(0deg, #050608 0%/);
  assert.match(mobileCss, /scroll-snap-type: x mandatory/);
  assert.match(mobileCss, /vivid-rails \+ \.vivid-rails::before/);
  assert.match(mobileCss, /vivid-continue-card \.vivid-card-media/);
  assert.match(read("../home.html"), /vivid-apple-tv-mobile\.css\?v=apple-tv-mobile-2/);
  assert.match(read("../service-worker.js"), /vivid-cinema-shell-v\d+/);
});


test("Vivid typography uses real bold weights consistently across the shared design system", () => {
  const systemCss = stripComments(read("../styles/vivid-system.css"));
  assert.match(systemCss, /font-weight:\s*400/);
  assert.match(systemCss, /font-weight:\s*700/);
  assert.match(systemCss, /font-weight:\s*600/);
  assert.match(systemCss, /text-transform:\s*none/);
  assert.match(systemCss, /font-synthesis:\s*weight/);
  assert.match(read("../service-worker.js"), /vivid-cinema-shell-v\d+/);
});


test("mascot video loads near the viewport and retries muted inline playback", () => {
  const home = read("../home.html");
  const autoplay = read("../scripts/mascot-autoplay.js");
  assert.match(home, /class="vivid-mascot-video" muted loop playsinline preload="none"/);
  assert.match(home, /assets\/videos\/vivid-mascot\.MP4/);
  assert.match(read("../scripts/app-shell.js"), /scripts\/mascot-autoplay\.js\?v=2/);
  assert.match(autoplay, /video\.play\(\)/);
  assert.doesNotMatch(autoplay, /setAttribute\("autoplay"/, "the video must not force eager loading before it is visible");
  assert.match(autoplay, /else if \(!video\.paused\) video\.pause\(\)/, "the mascot pauses when it leaves the viewport");
  assert.match(autoplay, /IntersectionObserver/);
  assert.match(autoplay, /visibilitychange/);
  assert.match(read("../service-worker.js"), /vivid-cinema-shell-v\d+/);
  assert.match(read("../service-worker.js"), /scripts\/mascot-autoplay\.js\?v=2/);
});


test("Home loads the current audit stylesheet once, without a duplicate cache-busting request", () => {
  const home = read("../home.html");
  const references = [...home.matchAll(/<link\b[^>]*href=["']([^"']*vivid-audit-fixes\.css(?:\?[^"']*)?)["'][^>]*>/g)]
    .map((match) => match[1]);
  assert.deepEqual(references, ["styles/vivid-audit-fixes.css?v=top-safe-1"]);
});

test("app Home exposes the official download page on desktop, mobile, and footer navigation", () => {
  const home = read("../home.html");
  assert.ok((home.match(/href="downloads\.html" data-app-download-link/g) || []).length >= 3, "desktop, mobile, and footer links use the shared download-link hook");


  const sw = read("../service-worker.js");
  assert.match(sw, /vivid-cinema-shell-v\d+/);
  assert.match(sw, /"\.\/downloads\.html"/);
  assert.match(sw, /"\.\/styles\/downloads\.css"/);
  assert.match(sw, /"\.\/scripts\/downloads\.js\?v=direct-download-v\d+"/);
});


test("home hero has immediate fallback content and uses bounded, cached TMDB requests", () => {
  const home = read("../home.html");
  const js = read("../scripts/tflix-hero.js");
  assert.match(home, /hero-fallback/);
  assert.match(home, /Your next favourite is waiting\./);
  assert.match(home, /href="discover\.html"/);
  assert.match(js, /const HERO_CACHE_KEY = "vivid:home-hero:v1"/);
  assert.match(js, /const HERO_CACHE_TTL_MS = 6 \* 60 \* 60 \* 1000/);
  assert.match(js, /const HERO_REQUEST_TIMEOUT_MS = 5000/);
  assert.match(js, /renderHero\(cachedItems\)/);
  assert.match(js, /function loadMovieFallback\(\)/);
  assert.match(js, /loadMovieFallback\(\)/);
  assert.doesNotMatch(js, /await tmdbApi\.trending\("movie", "day", 1/);
});


test("TMDB catalogue requests retry transient failures and retain stale results during outages", () => {
  const tmdb = read("../scripts/tmdb.js");
  assert.match(tmdb, /async function fetchTmdbWithRetry/);
  assert.match(tmdb, /attempt<3/);
  assert.match(tmdb, /status===429 \|\| status>=500/);
  assert.match(tmdb, /staleEntry\?\.data&&isTransientTmdbError\(error\)/);
  assert.match(tmdb, /if\(inFlight\.get\(url\)===request\)inFlight\.delete\(url\)/);
});

test("Home shelves recover automatically after catalogue failures and when connectivity returns", () => {
  const script = read("../script.js");
  assert.match(script, /scheduleSectionRecovery\(key\)/);
  assert.match(script, /Math\.pow\(2,Math\.min\(attempt-1,5\)\)/);
  assert.match(script, /void loadSectionBatch\(\[key\]\)/);
  assert.match(script, /window\.addEventListener\("online"/);
});


test("TMDB retries a transient upstream failure before returning catalogue data", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) return { ok: false, status: 503, headers: { get: () => null } };
    return { ok: true, status: 200, json: async () => ({ results: [{ id: 42 }] }) };
  };
  try {
    const result = await tmdb("test/retry", { q: "resilience" }, { cache: false, timeoutMs: 1500 });
    assert.equal(calls, 2);
    assert.equal(result.results[0].id, 42);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("TMDB serves a previous successful response during a temporary network outage", async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let calls = 0;
  clearTmdbCache();
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) return { ok: true, status: 200, json: async () => ({ results: [{ id: 77 }] }) };
    throw new TypeError("Network unavailable");
  };
  try {
    const cached = await tmdb("test/stale", { q: "fallback" });
    Date.now = () => originalNow() + 6 * 60 * 1000;
    const fallback = await tmdb("test/stale", { q: "fallback" });
    assert.equal(fallback.results[0].id, 77);
    assert.equal(calls, 4);
    assert.equal(cached.results[0].id, 77);
  } finally {
    Date.now = originalNow;
    globalThis.fetch = originalFetch;
    clearTmdbCache();
  }
});


test("public landing page presents Anime as a free catalogue", () => {
  const landing = read("../index.html");
  const css = stripComments(read("../styles/vivid-landing-final.css"));
  const section = landing.slice(landing.indexOf('id="anime"'), landing.indexOf('id="why-vivid"'));
  assert.ok(section.includes("VIVID ANIME"));
  assert.ok(section.includes("FULL COLLECTION") || section.includes("full anime catalogue"));
  assert.ok(section.includes('href="anime.html"'));
  assert.ok(section.includes("Anime is free on Vivid."));
  assert.doesNotMatch(section, /SUBSCRIPTION|anime-premium-membership|Paystack/i);
  assert.match(css, /\.landing-anime-premium-section/);
  assert.match(css, /@media\(max-width:760px\)/);
  assert.match(css, /prefers-reduced-motion:reduce/);
});

test("Anime Premium landing assets are included in the updated offline app shell", () => {
  const sw = read("../service-worker.js");
  assert.match(sw, /vivid-cinema-shell-v\d+/);
  assert.match(sw, /\.\/styles\/vivid-landing-final\.css/);
});
