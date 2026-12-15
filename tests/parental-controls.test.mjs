import test from "node:test";
import assert from "node:assert/strict";
import { normalizeProfile } from "../scripts/profile-schema.js";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("Kids profiles default to conservative ratings and block unrated content", () => {
  const profile = normalizeProfile("child", { name: "Kids", isKids: true });
  assert.equal(profile.movieRatingLimit, "PG");
  assert.equal(profile.tvRatingLimit, "TV-PG");
  assert.equal(profile.allowUnrated, false);
  assert.deepEqual(profile.blockedGenreIds, [27, 53, 80, 10752]);
});

test("adult profiles retain unrestricted defaults", () => {
  const profile = normalizeProfile("adult", { name: "Adult" });
  assert.equal(profile.movieRatingLimit, "NC-17");
  assert.equal(profile.tvRatingLimit, "TV-MA");
  assert.equal(profile.allowUnrated, true);
  assert.deepEqual(profile.blockedGenreIds, []);
});

test("parental controls cover every discovery, saved-library and playback entry point", async () => {
  const [
    content, searchPage, discover, title, watch, service, searchEngine, collection,
    libraryPage, animePremiumLibrary, animePremiumDiscovery,
    animeTitle, animeWatch, person, offline, browserOffline
  ] = await Promise.all([
    read("../scripts/content.js"),
    read("../scripts/search-page.js"),
    read("../scripts/discover.js"),
    read("../scripts/title.js"),
    read("../scripts/watch.js"),
    read("../cloudflare/functions/lib/profile-service.js"),
    read("../scripts/search.js"),
    read("../scripts/collection.js"),
    read("../scripts/library-page.js"),
    read("../scripts/anime-premium-library.js"),
    read("../scripts/anime-premium-discovery.js"),
    read("../scripts/anime-premium-title.js"),
    read("../scripts/anime-premium-watch.js"),
    read("../scripts/person.js"),
    read("../scripts/downloads/desktop-offline.js"),
    read("../scripts/my-downloads.js")
  ]);

  for (const source of [
    content, searchPage, discover, title, watch, searchEngine, collection,
    libraryPage, animePremiumLibrary, animePremiumDiscovery,
    animeTitle, animeWatch, person, offline
  ]) assert.match(source, /parental-controls/);
  assert.match(browserOffline, /downloads\/desktop-offline\.js/);

  // The filtered Collection route uses direct TMDB discovery calls when filters
  // are active, so it must independently apply the policy before rendering.
  assert.match(collection, /await filterAllowedTitles\(sort\(data\.items\|\|\[\]\)\)/);
  assert.match(libraryPage, /filterAllowedTitles\(source\.favorites/);
  assert.match(libraryPage, /filterAllowedTitles\(getContinueWatching\(8\)\)/);
  assert.match(animePremiumLibrary, /filterAllowedTitles\(source\.watchlist/);
  assert.match(animePremiumDiscovery, /filterAllowedTitles\(raw\.flatMap/);

  assert.match(service, /parent-authorization-required/);
  assert.match(service, /parent-pin-required/);
  const pin = await read("../api/profile-pin.js");
  assert.match(pin, /kids-parent-pin-required/);
  assert.match(pin, /isKids: profileSnapshot\.data\(\)\?\.isKids === true/);
});


test("Kids mode has a restricted route boundary and dedicated navigation", async () => {
  const [shell, kidsHome, kidsStyle] = await Promise.all([
    read("../scripts/app-shell.js"),
    read("../scripts/kids-home.js"),
    read("../styles/vivid-kids-mode.css")
  ]);
  assert.match(shell, /const claimedKids = tokenResult\.claims\.isKids === true/);
  assert.match(shell, /allowedKidsPages = new Set\(\["home\.html", "search\.html", "title\.html", "watch\.html", "library\.html", "profiles\.html"\]\)/);
  assert.match(shell, /window\.location\.replace\("home\.html"\)/);
  assert.match(shell, /function syncKidsNavigation\(\)/);
  assert.match(shell, /Switch profile/);
  assert.match(shell, /Find a story/);
  assert.match(shell, /My library/);
  assert.match(kidsHome, /vivid-kids-welcome/);
  assert.match(kidsStyle, /data-vivid-kids="true"/);
  assert.match(kidsStyle, /vivid-kids-welcome/);
  assert.match(kidsStyle, /vivid-kids-navigation/);
});


test("Kids sessions do not initialize analytics or product telemetry", async () => {
  const [analytics, googleTag, pulse] = await Promise.all([
    read("../scripts/analytics.js"),
    read("../scripts/google-tag.js"),
    read("../scripts/vivid-pulse.js")
  ]);
  assert.match(analytics, /token\.claims\?\.isKids === true/);
  assert.match(analytics, /window\.vividKidsMode === true/);
  assert.match(googleTag, /token\.claims\?\.isKids === true/);
  assert.match(googleTag, /if \(window\.vividKidsMode === true \|\| window\.__vividGtagLoaded\) return/);
  assert.match(pulse, /token\.claims\?\.isKids === true/);
  assert.match(pulse, /window\.vividKidsMode === true \|\|/);
  assert.match(pulse, /if \(window\.vividKidsMode === true\) return;/);
});

test("Kids age bands normalize to explicit safe defaults", () => {
  const little = normalizeProfile("little", { name: "Little", isKids: true, kidsAgeBand: "little" });
  const younger = normalizeProfile("younger", { name: "Younger", isKids: true, kidsAgeBand: "younger" });
  const older = normalizeProfile("older", { name: "Older", isKids: true, kidsAgeBand: "older" });
  const teens = normalizeProfile("teens", { name: "Teens", isKids: true, kidsAgeBand: "teens" });
  assert.deepEqual(
    [little.movieRatingLimit, little.tvRatingLimit, little.kidsSearchEnabled],
    ["G", "TV-Y", false]
  );
  assert.equal(younger.kidsSearchEnabled, true);
  assert.equal(older.kidsAgeBand, "older");
  assert.equal(teens.kidsAgeBand, "teens");
  assert.equal(little.allowUnrated, false);
});

test("Kids experience preferences are server-persisted and search is route-gated", async () => {
  const [schema, service, shell, kidsHome, home] = await Promise.all([
    read("../scripts/profile-schema.js"),
    read("../cloudflare/functions/lib/profile-service.js"),
    read("../scripts/app-shell.js"),
    read("../scripts/kids-home.js"),
    read("../home.html")
  ]);
  assert.match(schema, /KIDS_AGE_BANDS/);
  assert.match(schema, /kidsAgeBand:/);
  assert.match(schema, /kidsSearchEnabled:/);
  assert.match(service, /"kidsAgeBand","kidsSearchEnabled"/);
  assert.match(service, /kidsAgeBand: body\.kidsAgeBand/);
  assert.match(shell, /page === "search\.html" && !window\.vividKidsProfile\.searchEnabled/);
  assert.match(shell, /window\.vividKidsProfile\?\.searchEnabled === false/);
  assert.match(kidsHome, /\["kidsFamily", "Top 10 Kids on Vivid"/);
  assert.match(kidsHome, /getCuratedPage\(key, 1\)/);
  assert.match(home, /scripts\/kids-home\.js/);
});


test("Kids home is isolated from adult shelves, hero, genres and telemetry until profile verification", async () => {
  const [shell, kidsHome, home, policy, advertising] = await Promise.all([
    read("../scripts/app-shell.js"),
    read("../scripts/kids-home.js"),
    read("../home.html"),
    read("../scripts/parental-controls.js"),
    read("../scripts/advertising.js")
  ]);
  assert.match(shell, /const routeSegment = location\.pathname/);
  assert.match(shell, /const activeIsKids = claimedKids \|\| activeProfile\.isKids === true/);
  assert.match(shell, /window\.vividKidsMode = true/);
  assert.match(shell, /finishVividProfileGate\(\)/);
  assert.match(shell, /afterVividProfileGate\(\(\) => \{ void import\("\.\/analytics\.js"/);
  assert.match(shell, /loadAdultHomeExperience\(\)/);
  assert.match(home, /data-vivid-profile-gate="pending"/);
  assert.doesNotMatch(home, /src="script\.js/);
  assert.doesNotMatch(home, /src="scripts\/home-optional-resources\.js/);
  assert.match(kidsHome, /Top 10 Kids on Vivid/);
  assert.match(kidsHome, /animatedHijinks/);
  assert.doesNotMatch(kidsHome, /a\[data-search-trigger\]/);
  assert.match(kidsHome, /makeHero\(featured\)/);
  assert.match(kidsHome, /card\.dataset\.rank = String\(index \+ 1\)/);
  assert.match(kidsHome, /dataset\.vividProfileGate = "ready"/);
  assert.match(policy, /await waitForProfileGate\(\)/);
  assert.match(policy, /window\.vividKidsMode === true \? \[\] : list/);
  assert.match(policy, /if \(window\.vividKidsMode !== true\) output\[index\] = item/);
  assert.match(policy, /isTitleAllowed\(item, \{ profile \}\)/);
  assert.match(advertising, /vividProfileGateReady !== true/);
});

test("Kids autoplay is opt-in and parent controls persist on the server", async () => {
  const defaultKids = normalizeProfile("kids-default", { isKids: true });
  const enabledKids = normalizeProfile("kids-enabled", { isKids: true, kidsAutoplayEnabled: true });
  assert.equal(defaultKids.kidsAutoplayEnabled, false);
  assert.equal(enabledKids.kidsAutoplayEnabled, true);
  const [schema, service, parentPage, parentScript, shell, watch, parental] = await Promise.all([
    read("../scripts/profile-schema.js"),
    read("../cloudflare/functions/lib/profile-service.js"),
    read("../parent-controls.html"),
    read("../scripts/parent-controls.js"),
    read("../scripts/app-shell.js"),
    read("../scripts/watch.js"),
    read("../scripts/parental-controls.js")
  ]);
  assert.match(schema, /kidsAutoplayEnabled: isKids \? data\.kidsAutoplayEnabled === true : true/);
  assert.match(service, /kidsAutoplayEnabled: body\.kidsAutoplayEnabled \?\? existing\.kidsAutoplayEnabled/);
  assert.match(service, /"kidsSearchEnabled","kidsAutoplayEnabled"/);
  assert.match(parentPage, /id="parent-autoplay-enabled"/);
  assert.match(parentScript, /claims\.profileId !== "owner"/);
  assert.match(parentScript, /kidsAutoplayEnabled: \$\("parent-autoplay-enabled"\)\.checked/);
  assert.match(parentScript, /allowUnrated: false/);
  assert.match(parentScript, /Blocked titles must use movie:ID or tv:ID/);
  assert.match(shell, /page === "parent-controls\.html" && claimedProfileId !== "owner"/);
  assert.match(shell, /page === "parent-controls\.html" && activeProfile\.isOwner !== true/);
  assert.match(watch, /getParentalPlaybackPreferences/);
  assert.match(watch, /if \(!parentalPolicyReady \|\| !parentalPolicyAllowed\) return/);
  assert.match(watch, /Checking viewing permissions/);
  assert.match(watch, /window\.vividKidsProfile\?\.autoplayEnabled !== true/);
  assert.match(parental, /Kids custom-token claim is never downgraded/);
  assert.match(parental, /token\.claims\.isKids === true && currentProfile\.isKids !== true/);
  assert.match(parental, /else if \(profileId === "owner"\)/);
  assert.match(parental, /kidsAutoplayEnabled: false/);
});

test("Parent Control Centre retains PIN-backed profile security boundaries", async () => {
  const [pin, cloudPin, service, parentScript] = await Promise.all([
    read("../api/profile-pin.js"),
    read("../cloudflare/functions/api/profile-pin.js"),
    read("../cloudflare/functions/lib/profile-service.js"),
    read("../scripts/parent-controls.js")
  ]);
  assert.match(pin, /PIN_ATTEMPT_LIMIT = 5/);
  assert.match(pin, /PIN_LOCKOUT_MS = 15 \* 60 \* 1000/);
  assert.match(pin, /PIN_RATE_LIMIT = 30/);
  assert.match(pin, /600000/);
  assert.match(cloudPin, /PIN_ATTEMPT_LIMIT = 5/);
  assert.match(cloudPin, /PIN_LOCKOUT_MS = 15 \* 60 \* 1000/);
  assert.match(cloudPin, /SESSION_TTL_MS = 8 \* 60 \* 60 \* 1000/);
  assert.match(cloudPin, /SESSION_IDLE_TIMEOUT_MS = 30 \* 60 \* 1000/);
  assert.match(cloudPin, /body\.pinHash/);
  assert.doesNotMatch(cloudPin, /body\.pin\b/);
  assert.match(cloudPin, /kids-parent-pin-required/);
  assert.match(service, /requireUnlockedProfile\(db, user, user\.profileId\)/);
  assert.match(service, /Only the Main Profile can change Kids Mode and parental controls/);
  assert.match(service, /profile-mode-changed/);
  assert.match(service, /profileModeChanged/);
  assert.match(service, /Could not revoke profile sessions after a viewing-mode change/);
  assert.match(parentScript, /claims\.profileId !== "owner"/);
});


test("home profile gate does not wait twice for Firebase auth and recovers from stalled startup", async () => {
  const [shell, home] = await Promise.all([
    read("../scripts/app-shell.js"),
    read("../home.html")
  ]);
  assert.match(shell, /onAuthStateChanged\(auth, \(user\) =>/);
  assert.doesNotMatch(shell, /await auth\.authStateReady\(\)/);
  const initStart = shell.indexOf("function initAppShell()");
  const authStart = shell.indexOf("if (isHomePage) syncAccountNavigation();", initStart);
  const navigationStart = shell.indexOf("syncNavigation();", initStart);
  assert.ok(authStart > initStart && navigationStart > authStart,
    "home auth/profile gate must start before navigation enhancements");
  assert.match(shell, /enhanced navigation could not initialize; keeping page navigation available/);
  assert.match(shell, /showAuthBootstrapRecoveryNotice\(\)/);
  assert.match(shell, /releaseHomeForPublicBrowsing\("Firebase auth bootstrap timed out"\)/);
  assert.match(shell, /Account services are temporarily unavailable. You can still browse Vivid./);
  assert.match(shell, /window\.vividAuthUnavailable = true/);
  assert.match(shell, /if \(!releaseHomeForPublicBrowsing\(error\)\) showAuthBootstrapRecoveryNotice\(\)/);
  assert.match(shell, /Retry connection/);
  assert.match(shell, /}, 9000\)/);
  assert.match(shell, /vivid-profile-gate-blocked/);
  assert.match(home, /z-index:2147483000/);
  assert.match(home, /vivid:profile-gate-ready/);
  assert.match(home, /vivid:profile-gate-blocked/);
  assert.match(home, /ordinary mobile browsers too/);
  assert.match(home, /vivid-startup-recovery/);
  assert.match(home, /Retry loading/);
});
