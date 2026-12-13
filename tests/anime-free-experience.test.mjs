import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");
const [anime, legacy, shell, worker, playback, progress, profile, title, watch, library, providers, watchPage, guide, titlePage, titleCss] = await Promise.all([
  read("../anime.html"),
  read("../anime-premium.html"),
  read("../scripts/app-shell.js"),
  read("../service-worker.js"),
  read("../cloudflare/functions/api/anime-premium/playback.js"),
  read("../cloudflare/functions/api/anime-premium/progress.js"),
  read("../cloudflare/functions/api/anime-premium/profile.js"),
  read("../scripts/anime-premium-title.js"),
  read("../scripts/anime-premium-watch.js"),
  read("../scripts/anime-premium-library.js"),
  read("../scripts/playback/anime-premium-providers.js"),
  read("../anime-premium-watch.html"),
  read("../anime-streaming.html"),
  read("../anime-premium-title.html"),
  read("../styles/vivid-anime-premium-title.css")
]);

test("the canonical Anime page is the full catalogue and has no subscription checkout", () => {
  assert.match(anime, /data-vivid-page="anime"/);
  assert.match(anime, /scripts\/anime-premium-discovery\.js/);
  assert.match(anime, /vap-catalogue-grid/);
  assert.doesNotMatch(anime, /anime-premium-membership|Paystack|subscribe|membership/i);
  assert.match(legacy, /window\.location\.replace\("anime\.html"/);
});

test("shared navigation exposes one Anime destination", () => {
  assert.match(shell, /navLink\("anime\.html", "bi-stars", "Anime"/);
  assert.doesNotMatch(shell, /"Free Anime"|"Premium"/);
  assert.match(shell, /VividCinemaAndroid/);
  assert.match(shell, /vividDownloads\?\.available/);
});

test("anime playback is free and does not require sign-in or membership entitlements", () => {
  assert.doesNotMatch(watch, /Sign in to watch|Sign in to continue|email-not-verified/);
  assert.match(watch, /No account or subscription is required/);
  assert.match(watch, /currentPlaybackSessionId = createLocalPlaybackSessionId\(\)/);
  assert.doesNotMatch(watch, /currentPlaybackSessionId = "";\s*const episodeNumber/);
  assert.match(watch, /resolveAnimePremiumProviderOptions/);
  assert.doesNotMatch(watch, /fetch\("\/api\/anime-premium\/playback"|fetch\("\/api\/anime-premium\/progress"|from "\.\/anime-library\.js"/);
  assert.match(title, /if \(watch\) watch\.hidden = false/);
  assert.match(watchPage, /Free anime playback/);
  assert.doesNotMatch(watchPage, /Sign in to watch|Account checked before playback/);
  assert.doesNotMatch(guide, /verified email is required to start supported anime playback/i);
  assert.match(providers, /vidplus/);
  assert.match(providers, /vidsrc/);
  assert.match(providers, /embedwave/);
  assert.match(providers, /vidrift/);
  assert.match(playback, /requirePremiumUser\(request, env\)/);
  assert.match(playback, /isAnimeMetadata\(metadata\)/);
  assert.match(playback, /animePremiumPlaybackSessions/);
  assert.doesNotMatch(playback, /hasPremiumMembership|animePremiumMemberships|premium-membership-required/);
  assert.match(progress, /session\.uid !== user\.uid/);
  assert.match(progress, /sessionExpiry <= Date\.now\(\)/);
  assert.doesNotMatch(progress, /hasPremiumMembership|animePremiumMemberships|premium-membership-required/);
  assert.match(profile, /requirePremiumUser\(request, env\)/);
  assert.doesNotMatch(profile, /hasPremiumMembership|animePremiumMemberships|premium-membership-required/);
});

test("anime trailers play in an in-page Vivid modal rather than navigating to YouTube", () => {
  assert.match(titlePage, /<button class="vap-secondary" id="vap-title-trailer"/);
  assert.doesNotMatch(titlePage, /id="vap-title-trailer"[^>]*href=|target="_blank"/);
  assert.match(title, /function openAnimeTrailer/);
  assert.match(title, /youtube-nocookie\.com\/embed\//);
  assert.match(title, /function closeAnimeTrailer/);
  assert.match(titleCss, /\.vap-trailer-modal\.is-open/);
});

test("anime title, playback and library client flows do not call membership APIs", () => {
  for (const source of [title, watch, library]) {
    assert.doesNotMatch(source, /\/api\/anime-premium\/membership|anime-premium-membership\.html|Subscribe to Vivid Anime Premium/);
  }
});

test("retired subscription endpoints and pages are removed", async () => {
  for (const path of [
    "../anime-premium-membership.html",
    "../anime-premium-return.html",
    "../anime-premium-admin.html",
    "../cloudflare/functions/api/anime-premium/membership.js",
    "../cloudflare/functions/api/anime-premium/page-checkout.js",
    "../cloudflare/functions/api/anime-premium/checkout.js",
    "../cloudflare/functions/api/anime-premium/webhook.js",
    "../cloudflare/functions/api/anime-premium/cancel.js",
    "../cloudflare/functions/api/anime-premium/pricing.js"
  ]) {
    await assert.rejects(access(new URL(path, import.meta.url)));
  }
});

test("service worker cache version is bumped and no longer precaches free-preview or billing modules", () => {
  assert.match(worker, /vivid-cinema-shell-v432/);
  assert.doesNotMatch(worker, /anime-free-policy|anime-premium-membership\.js|anime-premium-return\.js|anime-premium-admin\.js|anime-premium-membership\.html/);
});
