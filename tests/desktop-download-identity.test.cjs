"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { matchesSelectedRelease, classifyReleaseQuality } = require("../desktop/download-release-identity.cjs");
const { DesktopDownloadEngine } = require("../desktop/download-engine.cjs");

test("movie release gate rejects similar titles and conflicting years", () => {
  const media = { media_type: "movie", title: "The Odyssey", year: "2026" };
  assert.equal(matchesSelectedRelease(media, { title: "YTS.MX.The.Odyssey.2026.1080p.WEB-DL" }), true);
  assert.equal(matchesSelectedRelease(media, { title: "An.Odyssey.of.Space.2026.1080p" }), false);
  assert.equal(matchesSelectedRelease(media, { title: "The.Odyssey.1997.1080p" }), false);
  assert.equal(matchesSelectedRelease(media, { title: "The.Odyssey.1080p" }), false);
  assert.equal(matchesSelectedRelease(media, { title: "The.Odyssey.2026.TRAILER.1080p" }), false);
});

test("anime-style release group prefixes do not break exact episode matching", () => {
  const media = { media_type: "tv", title: "Frieren Beyond Journey's End", season: 1, episode: 5 };
  assert.equal(matchesSelectedRelease(media, { title: "[SubsPlease] Frieren Beyond Journey's End - S01E05 (1080p)" }), true);
  assert.equal(matchesSelectedRelease(media, { title: "[SubsPlease] Frieren Beyond Journey's End - S01E06 (1080p)" }), false);
  assert.equal(matchesSelectedRelease(media, { title: "[Group] Another Frieren Beyond Journey's End S01E05" }), false);
});

test("quality classifier normalizes common release tags without claiming inspected resolution", () => {
  assert.equal(classifyReleaseQuality("Movie.2160p.WEB-DL"), "2160p");
  assert.equal(classifyReleaseQuality("Movie.4K.UHD"), "2160p");
  assert.equal(classifyReleaseQuality("Movie.1080p.BluRay"), "1080p");
  assert.equal(classifyReleaseQuality("Movie.720p"), "720p");
  assert.equal(classifyReleaseQuality("Movie.480p"), "480p");
  assert.equal(classifyReleaseQuality("Movie.WEB-DL"), "unknown");
});

test("main-process start revalidates provider title and ignores renderer-supplied magnet", async () => {
  const engine = Object.create(DesktopDownloadEngine.prototype);
  const trustedMagnet = "magnet:?xt=urn:btih:0123456789012345678901234567890123456789";
  let attached = null;
  engine.ready = Promise.resolve();
  engine.searchResults = new Map([["trusted", { title: "The Odyssey 2026 1080p", magnet: trustedMagnet }]]);
  engine.jobs = new Map();
  engine.activeDownloadIds = new Set();
  engine.queuedDownloadIds = new Set();
  engine.downloadQueue = [];
  engine.maxConcurrentDownloads = 3;
  engine.queuePumpRunning = false;
  engine.isShuttingDown = false;
  engine.client = { destroyed: false };
  engine.downloadPath = "C:\\Vivid\\Downloads";
  engine.persist = async () => {};
  engine.attachTorrent = job => { attached = job; };
  const started = await engine.start({
    id: "trusted",
    title: "The Odyssey 1997",
    magnet: "magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  }, { media_type: "movie", title: "The Odyssey", year: "2026" });
  assert.equal(started.status, "queued");
  assert.equal(attached.magnet, trustedMagnet);
  assert.equal(attached.resultTitle, "The Odyssey 2026 1080p");
  assert.equal(attached.media.year, "2026");
  await assert.rejects(
    engine.start({ id: "trusted" }, { media_type: "movie", title: "An Odyssey of Space", year: "2026" }),
    /does not match the selected title/
  );
});
