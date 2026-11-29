import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("native advertising supports independent, optional placement units", async () => {
  const advertising = await readFile(path.join(root, "scripts", "advertising.js"), "utf8");
  assert.match(advertising, /nativeBannerUnits: Object\.freeze/);
  assert.match(advertising, /primary: Object\.freeze/);
  assert.match(advertising, /secondary: Object\.freeze\(\{\s*enabled: false/);
  assert.match(advertising, /maxNativeRequestsPerSession: 8/);
  assert.match(advertising, /maxNativePlacementsPerPage: 2/);
  assert.match(advertising, /wasPlacementRequested/);
  assert.match(advertising, /vivid-native-ad-slot-\$\{page\}-\$\{placement\.key\}/);
  assert.match(advertising, /if \(!unit\?\.enabled \|\| !unit\.src \|\| !unit\.containerId\) return/);
});

test("all approved browsing pages define a primary and optional secondary position", async () => {
  const advertising = await readFile(path.join(root, "scripts", "advertising.js"), "utf8");
  for (const page of ["home", "discover", "collection", '"for-you"', "anime"]) {
    const pageStart = advertising.indexOf(`${page}: [`);
    assert.notEqual(pageStart, -1, `missing placement configuration for ${page}`);
    const pageEnd = advertising.indexOf("\n  ]", pageStart);
    assert.notEqual(pageEnd, -1, `unterminated placement configuration for ${page}`);
    const pageConfig = advertising.slice(pageStart, pageEnd);
    assert.match(pageConfig, /key: "primary"/);
    assert.match(pageConfig, /key: "secondary"/);
  }
  assert.match(advertising, /"watch", "watch-room", "watch-rooms", "live"/);
});

test("configured native ad anchors exist in their target pages", async () => {
  const placements = [
    ["home.html", ".vivid-catalogue-explore", "#top-10"],
    ["discover.html", ".vivid-discovery-results", ".vivid-discovery-filters"],
    ["collection.html", "#collection-grid", ".vivid-collection-toolbar"],
    ["for-you.html", "#recommendation-grid", ".vivid-for-you-controls"],
    ["anime.html", "#anime-grid", ".vivid-anime-controls"]
  ];
  for (const [page, ...selectors] of placements) {
    const html = await readFile(path.join(root, page), "utf8");
    for (const selector of selectors) {
      const token = selector.startsWith("#") ? `id="${selector.slice(1)}"` : `class="${selector.slice(1)}"`;
      assert.ok(html.includes(token) || (selector.startsWith(".") && new RegExp(`class="[^"]*\\\\b${selector.slice(1)}\\\\b[^"]*"`).test(html)), page + " is missing " + selector);
    }
  }
});

test("native ad presentation does not crop provider creatives", async () => {
  const style = await readFile(path.join(root, "styles", "vivid-advertising.css"), "utf8");
  const advertising = await readFile(path.join(root, "scripts", "advertising.js"), "utf8");
  assert.doesNotMatch(style, /max-height\s*:/);
  assert.doesNotMatch(style, /overflow\s*:\s*hidden/);
  assert.match(advertising, /Sponsored/);
});

test("Adsterra and HilltopAds script origins are explicitly allowed by the site CSP", async () => {
  const headers = await readFile(path.join(root, "_headers"), "utf8");
  assert.match(headers, /script-src[^\n]*https:\/\/bancadeltempoidea\.org/);
  assert.match(headers, /connect-src[^\n]*https:\/\/bancadeltempoidea\.org/);
  assert.match(headers, /script-src[^\n]*https:\/\/watchful-beyond\.com/);
  assert.match(headers, /connect-src[^\n]*https:\/\/watchful-beyond\.com/);
});

test("browsing pages use cache-busted advertising assets", async () => {
  for (const page of ["home.html", "discover.html", "collection.html", "anime.html", "for-you.html"]) {
    const html = await readFile(path.join(root, page), "utf8");
    assert.match(html, /styles\/vivid-advertising\.css\?v=2/);
    assert.match(html, new RegExp("scripts/advertising\\.js\\?v=" + (page === "home.html" ? "8" : "7")));
  }
});

test("HilltopAds Vivid Cinema Sponsored popunder is conservative and isolated", async () => {
  const advertising = await readFile(path.join(root, "scripts", "advertising.js"), "utf8");
  const vendor = await readFile(path.join(root, "scripts", "providers", "hilltopads-vivid-cinema-sponsored.js"), "utf8");
  assert.ok(advertising.includes("./scripts/providers/hilltopads-vivid-cinema-sponsored.js?v=1"));
  assert.ok(advertising.includes("maxScriptLoadsPerVisitorMs: 24 * 60 * 60 * 1000"));
  assert.ok(advertising.includes('eligiblePages: Object.freeze(["home", "discover", "collection", "for-you", "anime"])'));
  assert.ok(advertising.includes("vivid:popunder:last-script-load"));
  assert.match(advertising, /navigator\.globalPrivacyControl === true \|\| navigator\.doNotTrack === "1"/);
  assert.ok(advertising.includes("if (!config.eligiblePages.includes(page) || EXCLUDED_PAGES.has(page)) return;"));
  assert.ok(vendor.includes('"qty":1,"period":86400'));
  assert.ok(vendor.includes('"under":true'));
  assert.ok(vendor.includes('"onlyClickable":true'));
  assert.doesNotMatch(advertising, /aarems\.org/);
});

test("Kids profile sessions suppress every ad provider before any provider tag loads", async () => {
  const advertising = await readFile(path.join(root, "scripts", "advertising.js"), "utf8");
  assert.match(advertising, /async function isKidsProfileSession\(\)/);
  assert.match(advertising, /await auth\.authStateReady\(\)/);
  assert.match(advertising, /token\.claims\?\.isKids === true/);
  assert.match(advertising, /if \(window\.vividKidsMode === true \|\| await isKidsProfileSession\(\)\)/);
  assert.match(advertising, /window\.vividKidsMode = true/);
  assert.match(advertising, /document\.documentElement\.dataset\.vividKids = "true"/);
  assert.match(advertising, /script\[src\*="watchful-beyond\.com"\]/);
  assert.match(advertising, /script\[src\*="ptekuwiny\.pro"\]/);
});

test("native banners remain lazy-loaded and labelled as sponsored", async () => {
  const advertising = await readFile(path.join(root, "scripts", "advertising.js"), "utf8");
  assert.match(advertising, /IntersectionObserver/);
  assert.match(advertising, /fetchpriority", "low"/);
  assert.match(advertising, /aria-label", "Sponsored content"/);
});

test("adult analytics and Vivid Pulse are not globally disabled by transient profile-token failures", async () => {
  const analytics = await readFile(path.join(root, "scripts", "analytics.js"), "utf8");
  const googleTag = await readFile(path.join(root, "scripts", "google-tag.js"), "utf8");
  const pulse = await readFile(path.join(root, "scripts", "vivid-pulse.js"), "utf8");
  assert.match(analytics, /if \(window\.vividKidsMode === true\) return null;[\s\S]*?getAnalytics\(app\)/);
  assert.match(googleTag, /if \(window\.vividKidsMode === true\) return;[\s\S]*?window\.__vividGtagLoaded = true/);
  assert.match(pulse, /if \(window\.vividKidsMode === true\) return;[\s\S]*?beginTracking\(user, db, false\)/);
  assert.match(analytics, /if \(window\.vividKidsMode === true\) return;/);
  assert.match(pulse, /if \(window\.vividKidsMode === true \|\| !/);
});



test("premium sponsored display placements are limited to landing, newsroom, cast and title pages", async () => {
  const advertising = await readFile(path.join(root, "scripts", "advertising.js"), "utf8");
  const style = await readFile(path.join(root, "styles", "vivid-advertising.css"), "utf8");
  const approved = ["landing", "news", "person", "title"];
  for (const page of approved) {
    assert.ok(advertising.includes(`${page}: Object.freeze({ selector:`), `missing sponsored placement for ${page}`);
  }
  assert.match(advertising, /maxLoadsPerSession: 4/);
  assert.match(advertising, /rootMargin: "360px 0px"/);
  assert.match(advertising, /referrerPolicy = "no-referrer-when-downgrade"/);
  assert.ok(advertising.includes('navigator.globalPrivacyControl === true || navigator.doNotTrack === "1"'));
  assert.ok(advertising.includes('page !== "landing" && window.vividProfileGateReady !== true'));
  assert.match(advertising, /socialBar: false/);
  assert.match(style, /vivid-sponsored-display-slot/);
  assert.ok(!style.includes("overflow: hidden"));
});

test("new sponsored display pages load the shared ad runtime and responsive styling", async () => {
  for (const page of ["index.html", "news.html", "person.html", "title.html"]) {
    const html = await readFile(path.join(root, page), "utf8");
    assert.ok(html.includes("vivid-advertising.css?v=3"), `${page} is missing sponsored ad styling`);
    assert.ok(html.includes("scripts/advertising.js?v=10"), `${page} is missing the shared ad runtime`);
  }
});

test("sponsored display vendor is explicitly covered by CSP and service-worker cache", async () => {
  const headers = await readFile(path.join(root, "_headers"), "utf8");
  const worker = await readFile(path.join(root, "service-worker.js"), "utf8");
  assert.ok(headers.includes("script-src") && headers.includes("https://prizefamily.com"));
  assert.ok(headers.includes("connect-src") && headers.includes("https://prizefamily.com"));
  assert.ok(worker.includes("vivid-cinema-shell-v404"));
  assert.ok(worker.includes("vivid-advertising.css?v=3"));
});


test("premium sponsored display anchors exist at the intended low-disruption positions", async () => {
  const placements = [
    ["index.html", 'class="landing-footer"'],
    ["news.html", 'id="news-feed"'],
    ["person.html", 'class="vivid-footer"'],
    ["title.html", 'class="vivid-footer"']
  ];
  for (const [page, anchor] of placements) {
    const html = await readFile(path.join(root, page), "utf8");
    assert.ok(html.includes(anchor), `${page} is missing sponsored placement anchor ${anchor}`);
  }
  const advertising = await readFile(path.join(root, "scripts", "advertising.js"), "utf8");
  assert.ok(advertising.includes('news: Object.freeze({ selector: "#news-feed", position: "after" })'));
  assert.ok(advertising.includes('landing: Object.freeze({ selector: ".landing-footer", position: "before" })'));
});
