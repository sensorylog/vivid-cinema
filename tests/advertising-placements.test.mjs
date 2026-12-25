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
  assert.match(advertising, /maxStandardAdRequestsPerSession: 8/);
  assert.match(advertising, /maxNativePlacementsPerPage: 2/);
  assert.match(advertising, /wasStandardAdRequested/);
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

test("Adsterra remains allowed while removed ad networks are excluded from CSP", async () => {
  const headers = await readFile(path.join(root, "_headers"), "utf8");
  assert.match(headers, /script-src[^\n]*https:\/\/bancadeltempoidea\.org/);
  assert.match(headers, /connect-src[^\n]*https:\/\/bancadeltempoidea\.org/);
  assert.doesNotMatch(headers, /https:\/\/aarems\.org/);
  for (const host of ["watchful-beyond.com", "ptekuwiny.pro", "prizefamily.com"]) {
    assert.doesNotMatch(headers, new RegExp(host.replaceAll(".", "\\.")));
  }
});

test("browsing pages use cache-busted advertising assets", async () => {
  for (const page of ["home.html", "discover.html", "collection.html", "anime.html", "for-you.html"]) {
    const html = await readFile(path.join(root, page), "utf8");
    assert.match(html, /styles\/vivid-advertising\.css\?v=5/);
    assert.match(html, /scripts\/advertising\.js\?v=18/);
  }
});

test("intrusive Adsterra formats remain disabled and policy disclosures match", async () => {
  const advertising = await readFile(path.join(root, "scripts", "advertising.js"), "utf8");
  const privacy = await readFile(path.join(root, "privacy.html"), "utf8");
  const cookies = await readFile(path.join(root, "cookies.html"), "utf8");
  assert.match(advertising, /socialBar: false/);
  assert.ok(advertising.includes("const POPUNDER_CONFIG = Object.freeze({\n  enabled: false"));
  assert.match(privacy, /Adsterra Social Bar and Popunder formats are disabled/);
  assert.match(cookies, /Vivid does not load popunders or Social Bar formats/);
  assert.doesNotMatch(privacy, /Social Bar is enabled|Popunder tag is requested/);
});

test("standard ad frequency is shared and fails closed when session storage is unavailable", async () => {
  const advertising = await readFile(path.join(root, "scripts", "advertising.js"), "utf8");
  assert.ok(advertising.includes("function reserveStandardAdRequest("));
  assert.ok(advertising.includes("vivid:standard-ad-requests"));
  assert.ok(advertising.includes("total >= AD_CONFIG.maxStandardAdRequestsPerSession"));
  assert.ok(advertising.includes("catch {\n    return false;\n  }"));
  assert.ok(advertising.includes("reserveStandardAdRequest(page, placement.key)"));
  assert.ok(advertising.includes("typeCountKey: countKey"));
  assert.ok(advertising.includes('script.referrerPolicy = "no-referrer-when-downgrade"'));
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
  assert.ok(advertising.includes('if (page === "title")'));
  assert.ok(advertising.includes("if (event.detail?.title?.adult === true) return;"));
  assert.match(advertising, /rootMargin: "360px 0px"/);
  assert.match(advertising, /referrerPolicy = "no-referrer-when-downgrade"/);
  assert.match(advertising, /function hasAdvertisingPrivacyOptOut\(\)/);
  assert.match(advertising, /navigator\.globalPrivacyControl === true/);
  assert.match(advertising, /navigator\.doNotTrack === "1"/);
  assert.ok(advertising.includes('page !== "landing" && window.vividProfileGateReady !== true'));
  assert.match(advertising, /socialBar: false/);
  assert.ok(advertising.includes("const POPUNDER_CONFIG = Object.freeze({\n  enabled: false"));
  assert.match(style, /vivid-sponsored-display-slot/);
  assert.ok(!style.includes("overflow: hidden"));
});

test("new sponsored display pages load the shared ad runtime and responsive styling", async () => {
  for (const page of ["index.html", "news.html", "person.html", "title.html"]) {
    const html = await readFile(path.join(root, page), "utf8");
    assert.ok(html.includes(`vivid-advertising.css?v=${"5"}`), `${page} is missing sponsored ad styling`);
    assert.ok(html.includes("scripts/advertising.js?v=18"), `${page} is missing the shared ad runtime`);
  }
});

test("Adsterra display provider is covered by CSP and current service-worker cache", async () => {
  const headers = await readFile(path.join(root, "_headers"), "utf8");
  const worker = await readFile(path.join(root, "service-worker.js"), "utf8");
  assert.ok(headers.includes("https://bancadeltempoidea.org"));
  assert.ok(!headers.includes("https://prizefamily.com"));
  assert.match(worker, /vivid-cinema-shell-v\d+/);
  assert.ok(worker.includes("scripts/advertising.js?v=18"));
  assert.ok(!worker.includes("hilltopads-vivid-cinema-sponsored"));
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


import { isExplicitSexualSearchIntent, isExplicitlyAdultTitle } from "../scripts/adult-content-policy.js";

test("adult inventory requires an explicit adult-catalogue query, not a broad maturity rating", () => {
  for (const query of ["adult films", "erotic movies", "XXX cinema", "porn movies", "hentai anime", "sexual content titles", "sex movies", "nude films"]) {
    assert.equal(isExplicitSexualSearchIntent(query), true, query);
  }
  for (const query of ["R-rated movies", "NC-17 dramas", "violent thrillers", "romantic movies"]) {
    assert.equal(isExplicitSexualSearchIntent(query), false, query);
  }
});

test("only the source adult flag qualifies a title for adult inventory", () => {
  assert.equal(isExplicitlyAdultTitle({ adult: true }), true);
  assert.equal(isExplicitlyAdultTitle({ raw: { adult: true } }), true);
  assert.equal(isExplicitlyAdultTitle({ adult: false, certification: "NC-17" }), false);
  assert.equal(isExplicitlyAdultTitle({ certification: "R", genres: [{ name: "Romance" }] }), false);
  assert.equal(isExplicitlyAdultTitle({ overview: "mature themes" }), false);
});

test("adult Adsterra creative does not depend on an age-verification claim", async () => {
  const adultAds = await readFile(path.join(root, "scripts", "adult-advertising.js"), "utf8");
  const search = await readFile(path.join(root, "scripts", "search.js"), "utf8");
  const searchPage = await readFile(path.join(root, "scripts", "search-page.js"), "utf8");
  assert.doesNotMatch(adultAds, /adultAdsEligible|adultAdsProvider|adultAdsExpiresAt|age-attestation|yoti/i);
  assert.match(adultAds, /window\.vividKidsMode === true/);
  assert.match(adultAds, /navigator\.globalPrivacyControl === true/);
  assert.match(adultAds, /token\.claims\?\.isKids === true/);
  assert.match(adultAds, /isExplicitlyAdultTitle/);
  assert.match(search, /options\.includeAdult === true && isExplicitSexualSearchIntent\(q\)/);
  assert.match(search, /item\?\.adult === true/);
  assert.match(searchPage, /const includeAdult = isExplicitSexualSearchIntent\(query\)/);
  assert.doesNotMatch(searchPage, /isVerifiedAdultAdsEligible|age-attestation/i);
  assert.match(searchPage, /if \(!append && !isExplicitSexualSearchIntent\(query\)\) rememberSearch/);
  assert.match(searchPage, /existingAdultSlot = content\.querySelector/);
  assert.match(searchPage, /if \(existingAdultSlot\) content\.append\(existingAdultSlot\)/);
});

test("adult creative is available on approved browsing pages and excluded from Watch", async () => {
  const [searchHtml, titleHtml, watchHtml, adultAds] = await Promise.all([
    readFile(path.join(root, "search.html"), "utf8"),
    readFile(path.join(root, "title.html"), "utf8"),
    readFile(path.join(root, "watch.html"), "utf8"),
    readFile(path.join(root, "scripts", "adult-advertising.js"), "utf8")
  ]);
  assert.match(searchHtml, /scripts\/search-page\.js/);
  assert.match(titleHtml, /scripts\/adult-advertising\.js/);
  assert.doesNotMatch(watchHtml, /scripts\/adult-advertising\.js/);
  assert.match(adultAds, /"landing", "home", "discover", "collection", "for-you", "anime", "person", "title"/);
  assert.match(adultAds, /document\.body\?\.dataset\.vividPage === "landing" \|\| window\.vividProfileGateReady === true/);
  assert.doesNotMatch(adultAds, /vivid:watch-title-ready|mountAdultBanner\("watch"\)/);
});

test("adult creative frame is permitted by the existing Adsterra CSP origin", async () => {
  const headers = await readFile(path.join(root, "_headers"), "utf8");
  assert.match(headers, /frame-src[^\n]*https:\/\/bancadeltempoidea\.org/);
  assert.match(headers, /script-src[^\n]*https:\/\/bancadeltempoidea\.org/);
});


test("adult inventory is not loaded by authentication, account, donation, playback or utility pages", async () => {
  const excludedPages = [
    "watch.html",
    "login.html",
    "forgot-password.html",
    "verify-email.html",
    "auth.html",
    "account.html",
    "donate.html",
    "live.html",
    "downloads.html",
    "library.html",
    "achievements.html"
  ];
  for (const page of excludedPages) {
    const html = await readFile(path.join(root, page), "utf8");
    assert.doesNotMatch(html, /scripts\/adult-advertising\.js/, `${page} must not load adult advertising`);
  }
});


test("adult sponsored browsing creatives use a clear sensitive-content notice and deliberate view action", async () => {
  const adultAds = await readFile(path.join(root, "scripts", "adult-advertising.js"), "utf8");
  const style = await readFile(path.join(root, "styles", "vivid-advertising.css"), "utf8");
  assert.match(adultAds, /function setCreativeBlur\(slot, blurred\)/);
  assert.match(adultAds, /Explicit content/);
  assert.match(adultAds, /View content/);
  assert.match(adultAds, /Vivid has blurred this adult-sponsored content/);
  assert.match(adultAds, /slot\.dataset\.adBlurred = "false"/);
  assert.match(adultAds, /mountAdultBanner\(page, \{ blurred: true \}\)/);
  assert.match(style, /\[data-ad-blurred="true"\][\s\S]*?iframe/);
  assert.match(style, /vivid-adult-sponsored__sensitive/);
});

test("only explicit sexual searches with adult catalogue matches are unblurred", async () => {
  const adultAds = await readFile(path.join(root, "scripts", "adult-advertising.js"), "utf8");
  assert.match(adultAds, /isExplicitSexualSearchIntent\(query\) && items\.some\(isExplicitlyAdultTitle\)/);
  assert.match(adultAds, /if \(!explicitAdultSearch \|\| !await isAdultAdsAllowed\(\)\)/);
  assert.match(adultAds, /mountAdultBanner\("search", \{ blurred: false \}\)/);
  assert.match(adultAds, /removeSearchBanner\(\)/);
  assert.match(adultAds, /mountAdultBanner\("title", \{ blurred: true \}\)/);
});


test("all intended adult-sponsored browsing surfaces load the controller", async () => {
  const pages = ["index.html", "home.html", "discover.html", "collection.html", "for-you.html", "anime.html", "person.html", "title.html"];
  for (const page of pages) {
    const html = await readFile(path.join(root, page), "utf8");
    assert.match(html, /scripts\/adult-advertising\.js/, page + " must load the adult controller");
    assert.match(html, /vivid-advertising\.css\?v=/, page + " must load adult creative styling");
  }
  const searchPage = await readFile(path.join(root, "search.html"), "utf8");
  assert.match(searchPage, /scripts\/adult-advertising\.js/);
});


test("privacy and account UI describe the no-age-check adult-ad experience", async () => {
  const privacy = await readFile(path.join(root, "privacy.html"), "utf8");
  const account = await readFile(path.join(root, "account.html"), "utf8");
  assert.match(privacy, /Adult-sponsored creatives appear only on approved browsing surfaces in a 300×250 placement, are blurred by default/);
  assert.match(privacy, /explicitly searches for sexual-content titles/);
  assert.doesNotMatch(privacy + account, /Yoti|age-verification\.html|adultAdsEligible/i);
});


test("Search loads the adult controller so explicit sexual queries can use contextual inventory", async () => {
  const html = await readFile(path.join(root, "search.html"), "utf8");
  const controller = await readFile(path.join(root, "scripts", "adult-advertising.js"), "utf8");
  assert.match(html, /scripts\/adult-advertising\.js/);
  assert.match(controller, /vivid:search-results-ready/);
  assert.match(controller, /isExplicitSexualSearchIntent\(query\) && items\.some\(isExplicitlyAdultTitle\)/);
});

test("all standard ad requests respect Do Not Track and Global Privacy Control", async () => {
  const advertising = await readFile(path.join(root, "scripts", "advertising.js"), "utf8");
  assert.match(advertising, /function hasAdvertisingPrivacyOptOut\(\)/);
  assert.match(advertising, /navigator\.globalPrivacyControl === true/);
  assert.match(advertising, /navigator\.doNotTrack === "1"/);
  assert.match(advertising, /EXCLUDED_PAGES\.has\(page\) \|\| hasAdvertisingPrivacyOptOut\(\)/);
});

test("adult sponsored third-party requests are lazy-loaded near the viewport", async () => {
  const adultAds = await readFile(path.join(root, "scripts", "adult-advertising.js"), "utf8");
  assert.match(adultAds, /script\.setAttribute\("fetchpriority", "low"\)/);
  assert.match(adultAds, /new IntersectionObserver/);
  assert.match(adultAds, /rootMargin: "420px 0px"/);
  assert.match(adultAds, /if \(!slot\.isConnected \|\| slot\.dataset\.adRequested === "true"\) return/);
});


test("cookie disclosure matches adult ad behaviour and no longer describes a verification gate", async () => {
  const cookies = await readFile(path.join(root, "cookies.html"), "utf8");
  assert.match(cookies, /blurred by default/);
  assert.match(cookies, /explicitly search for sexual-content titles/);
  assert.match(cookies, /Do Not Track or Global Privacy Control/);
  assert.doesNotMatch(cookies, /trusted server-side 18\+ verification|age-verification integration|Yoti/i);
});


test("adult sponsored inventory uses the supplied responsive 300x250 Adsterra unit", async () => {
  const adultAds = await readFile(path.join(root, "scripts", "adult-advertising.js"), "utf8");
  const style = await readFile(path.join(root, "styles", "vivid-advertising.css"), "utf8");
  assert.ok(adultAds.includes('key: "3365f2ab8b27755134ccdf4d3c3c9d34"'))
  assert.ok(adultAds.includes('src: "https://bancadeltempoidea.org/22/3365f2ab8b27755134ccdf4d3c3c9d34"'))
  assert.ok(adultAds.includes("width: 300") && adultAds.includes("height: 250"));
  assert.match(style, /width: 300px !important/);
  assert.match(style, /height: 250px !important/);
  assert.match(style, /vivid-adult-sponsored__sensitive-action/);
});

test("Google AdSense integration is staged safely and restricted to approved web content surfaces", async () => {
  const advertising = await readFile(path.join(root, "scripts", "advertising.js"), "utf8");
  const adsTxt = await readFile(path.join(root, "ads.txt"), "utf8");
  const headers = await readFile(path.join(root, "_headers"), "utf8");
  assert.match(advertising, /const ADSENSE_CONFIG = Object\.freeze\(\{/);
  assert.match(advertising, /const ADSENSE_CONFIG = Object\.freeze\(\{[\s\S]*?enabled: true/);
  assert.match(advertising, /publisherId: "ca-pub-6559393992371691"/);
  assert.match(advertising, /slotId: "9430062600"/);
  assert.match(advertising, /pagead2\.googlesyndication\.com\/pagead\/js\/adsbygoogle\.js/);
  assert.match(advertising, /data-ad-client/);
  assert.match(advertising, /data-ad-slot/);
  assert.match(advertising, /isEligibleAdsenseWebContext\(\)/);
  assert.match(advertising, /createAdsensePlacements\(page\)/);
  assert.match(adsTxt, /^google\.com, pub-6559393992371691, DIRECT, f08c47fec0942fa0$/m);
  assert.match(advertising, /hostname === "vivid-cinema\.pages\.dev"/);
  const scriptSrc = headers.match(/script-src ([^;]+)/)?.[1] || "";
  assert.doesNotMatch(scriptSrc, /https:\/\/pagead2\.googlesyndication\.com/);
  assert.doesNotMatch(headers, /script-src[^\n]*'unsafe-eval'/);
  for (const excluded of ['"watch"', '"watch-room"', '"account"', '"login"']) {
    assert.ok(advertising.includes(excluded), `missing excluded page ${excluded}`);
  }
});

test("AdSense placements cover six content-rich browsing pages with a visible Sponsored links disclosure", async () => {
  const advertising = await readFile(path.join(root, "scripts", "advertising.js"), "utf8");
  const adultAds = await readFile(path.join(root, "scripts", "adult-advertising.js"), "utf8");
  const adsenseConfig = advertising.slice(advertising.indexOf("const ADSENSE_CONFIG"));
  const pages = {
    home: ["#top-10", "#top-10-rail > *", 8],
    discover: ["#discovery-grid", ".vivid-discovery-card", 12],
    collection: ["#collection-grid", ".vivid-discovery-card", 12],
    '"for-you"': ["#recommendation-grid", ".vivid-for-you-card", 6],
    anime: ["#vap-catalogue-grid", ".vap-identity-card", 12],
    news: ["#vivid-editorial-feed", ".vivid-editorial-card", 6]
  };
  for (const [page, [selector, itemSelector, minimum]] of Object.entries(pages)) {
    const pageStart = adsenseConfig.indexOf(page + ': Object.freeze({');
    assert.notEqual(pageStart, -1, "missing AdSense page " + page);
    const pageEnd = adsenseConfig.indexOf("\n    })", pageStart);
    const config = adsenseConfig.slice(pageStart, pageEnd);
    assert.ok(config.includes('selector: "' + selector + '"'), "wrong anchor for " + page);
    assert.ok(config.includes('itemSelector: "' + itemSelector.replaceAll("\\\\", "") + '"') || config.includes(itemSelector), "missing item selector for " + page);
    assert.ok(config.includes("minimumItems: " + minimum), "wrong content threshold for " + page);
  }
  assert.match(advertising, /maxLoadsPerSession: 3/);
  assert.match(advertising, /anchor\.querySelectorAll\(placement\.itemSelector \|\| "\*"\)\.length < minimumItems/);
  assert.match(advertising, /Sponsored links/);
  assert.match(advertising, /aria-label", "Sponsored links"/);
  assert.match(advertising, /document\.querySelector\("script\[nonce\]"\)/);
  assert.match(advertising, /script\.nonce = nonce/);
  assert.match(advertising, /hasAdvertisingPrivacyOptOut\(\) \|\| !isEligibleAdsenseWebContext\(\)/);
  assert.match(advertising, /window\.vividAdsenseEnabledForPage === true\) return/);
  assert.match(adultAds, /if \(window\.vividAdsenseEnabledForPage === true\) return/);
  assert.match(advertising, /"watch", "watch-room", "watch-rooms", "live"/);
});

test("AdSense nonce middleware protects every eligible browsing page", async () => {
  const middleware = await readFile(path.join(root, "cloudflare", "functions", "_middleware.js"), "utf8");
  for (const page of ["/home.html", "/discover.html", "/collection.html", "/for-you.html", "/anime.html", "/news.html"]) {
    assert.ok(middleware.includes('"' + page + '"'), "missing nonce middleware path " + page);
  }
  assert.match(middleware, /const ADSENSE_PAGE_PATHS = new Set/);
  assert.match(middleware, /ADSENSE_PAGE_PATHS\.has\(url\.pathname\)/);
  assert.match(middleware, /addNonceToScriptPolicy\(BASE_CSP, nonce\)/);
  assert.match(middleware, /frame-src/);
  assert.match(middleware, /'strict-dynamic'/);
  assert.match(middleware, /setAttribute\("nonce", nonce\)/);
  assert.match(middleware, /private, no-store/);
  const scriptSrc = middleware.match(/script-src ([^;]+)/)?.[1] || "";
  assert.doesNotMatch(scriptSrc, /unsafe-eval|https:\\s*;/);
});

test("Google advertising disclosures match the enabled AdSense placements", async () => {
  const privacy = await readFile(path.join(root, "privacy.html"), "utf8");
  const cookies = await readFile(path.join(root, "cookies.html"), "utf8");
  const docs = await readFile(path.join(root, "docs", "adsense-integration.md"), "utf8");
  assert.match(privacy, /Google AdSense is enabled for labelled responsive placements/);
  assert.match(cookies, /Google AdSense is enabled for labelled responsive placements/);
  assert.match(docs, /Google AdSense integration — website activation/);
  assert.match(docs, /certified CMP/);
  assert.match(docs, /publisher-side checks/);
});
test("Newsroom never loads the adult Adsterra runtime", async () => {
  const news = await readFile(path.join(root, "news.html"), "utf8");
  const adultAds = await readFile(path.join(root, "scripts", "adult-advertising.js"), "utf8");
  assert.doesNotMatch(news, /scripts\/adult-advertising\.js/);
  assert.doesNotMatch(adultAds.slice(adultAds.indexOf("const ELIGIBLE_BROWSING_PAGES"), adultAds.indexOf("let activePlacement")), /"news"/);
});
