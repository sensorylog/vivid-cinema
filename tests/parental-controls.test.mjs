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
    libraryPage, animePremiumLibrary, freeAnime, animePremiumDiscovery,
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
    read("../scripts/anime.js"),
    read("../scripts/anime-premium-discovery.js"),
    read("../scripts/anime-premium-title.js"),
    read("../scripts/anime-premium-watch.js"),
    read("../scripts/person.js"),
    read("../scripts/downloads/desktop-offline.js"),
    read("../scripts/my-downloads.js")
  ]);

  for (const source of [
    content, searchPage, discover, title, watch, searchEngine, collection,
    libraryPage, animePremiumLibrary, freeAnime, animePremiumDiscovery,
    animeTitle, animeWatch, person, offline, browserOffline
  ]) assert.match(source, /parental-controls/);

  // The filtered Collection route uses direct TMDB discovery calls when filters
  // are active, so it must independently apply the policy before rendering.
  assert.match(collection, /await filterAllowedTitles\(sort\(data\.items\|\|\[\]\)\)/);
  assert.match(libraryPage, /filterAllowedTitles\(source\.favorites/);
  assert.match(libraryPage, /filterAllowedTitles\(getContinueWatching\(8\)\)/);
  assert.match(animePremiumLibrary, /filterAllowedTitles\(source\.watchlist/);
  assert.match(freeAnime, /filterAllowedTitles\(resolved\)/);
  assert.match(animePremiumDiscovery, /filterAllowedTitles\(raw\.flatMap/);

  assert.match(service, /parent-authorization-required/);
  assert.match(service, /parent-pin-required/);
  const pin = await read("../api/profile-pin.js");
  assert.match(pin, /kids-parent-pin-required/);
  assert.match(pin, /isKids: profileSnapshot\.data\(\)\?\.isKids === true/);
});


test("Kids mode has a restricted route boundary and dedicated navigation", async () => {
  const shell = await read("../scripts/app-shell.js");
  const kidsStyle = await read("../styles/vivid-kids-mode.css");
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
  assert.match(pulse, /Tracking paused while profile mode is verified/);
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
  assert.match(kidsHome, /\["kidsFamily", "Animated adventures"/);
  assert.match(kidsHome, /getCuratedPage\(key, 1\)/);
  assert.match(home, /scripts\/kids-home\.js/);
});
