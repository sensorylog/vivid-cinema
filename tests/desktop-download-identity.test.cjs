"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { matchesSelectedRelease, classifyReleaseQuality } = require("../desktop/download-release-identity.cjs");
const { DesktopDownloadEngine, dedupeSearchRows, filterVerifiedSearchEntries, rankSearchEntries } = require("../desktop/download-engine.cjs");

test("search result deduplication handles provider fallback identities without throwing", () => {
  const rows = dedupeSearchRows([
    { title: "The Odyssey 2026 1080p", provider: "Alpha", size: "2 GB", seeds: 10, peers: 2 },
    { title: "The Odyssey 2026 1080p", provider: "Alpha", size: "2 GB", seeds: 12, peers: 3 },
    { title: "The Odyssey 2026 1080p", provider: "Beta", size: "2 GB", seeds: 5, peers: 1 }
  ]);
  assert.equal(rows.size, 1, "hashless duplicate mirrors collapse across providers");
  const alpha = [...rows.values()].find(entry => entry.providers.has("Alpha"));
  assert.equal(alpha.providers.has("Beta"), true);
  assert.equal(alpha.seeds, 12);
  assert.equal(alpha.peers, 3);
});

test("search result discovery does not discard releases with unknown seed counts", () => {
  const rows = dedupeSearchRows([
    { title: "[QxR] The Odyssey 2026 720p", provider: "Provider A", size: "1.4 GB" },
    { title: "The Odyssey 2026 480p", provider: "Provider B", size: "700 MB", seeds: 0, peers: 0 }
  ]);
  assert.equal(rows.size, 2);
  assert.equal([...rows.values()].some(entry => entry.title.includes("480p")), true);
});

test("movie release gate accepts omitted years and provider-specific release groups", () => {
  const media = { media_type: "movie", title: "The Odyssey", year: "2026" };
  assert.equal(matchesSelectedRelease(media, { title: "YTS.MX.The.Odyssey.2026.1080p.WEB-DL" }), true);
  assert.equal(matchesSelectedRelease(media, { title: "An.Odyssey.of.Space.2026.1080p" }), false);
  assert.equal(matchesSelectedRelease(media, { title: "The.Odyssey.1997.1080p" }), false);
  assert.equal(matchesSelectedRelease(media, { title: "The.Odyssey.1080p" }), true);
  assert.equal(matchesSelectedRelease(media, { title: "[Unknown.ReleaseGroup] The.Odyssey.WEB-DL" }), true);
  assert.equal(matchesSelectedRelease(media, { title: "Odyssey.2026.1080p" }), true);
  assert.equal(matchesSelectedRelease(media, { title: "The.Odyssey.2026.TRAILER.1080p" }), false);
});

test("anime-style release group prefixes do not break exact episode matching", () => {
  const media = { media_type: "tv", title: "Frieren Beyond Journey's End", season: 1, episode: 5 };
  assert.equal(matchesSelectedRelease(media, { title: "[SubsPlease] Frieren Beyond Journey's End - S01E05 (1080p)" }), true);
  assert.equal(matchesSelectedRelease(media, { title: "[SubsPlease] Frieren Beyond Journey's End - S01E06 (1080p)" }), false);
  assert.equal(matchesSelectedRelease(media, { title: "[Group] Another Frieren Beyond Journey's End S01E05" }), false);
});

test("Windows search filters unrelated and conflicting-year releases before returning results", () => {
  const media = { media_type: "movie", title: "The Odyssey", year: "2026" };
  const candidates = [
    { title: "The.Odyssey.2026.1080p" },
    { title: "An.Odyssey.of.Space.2026.1080p" },
    { title: "The.Odyssey.1997.1080p" },
    { title: "The.Odyssey.1997.2026.1080p" },
    { title: "The.Odyssey.1080p" }
  ];
  assert.deepEqual(filterVerifiedSearchEntries(candidates, media).map(item => item.title), [
    "The.Odyssey.2026.1080p", "The.Odyssey.1080p"
  ]);
  assert.throws(() => filterVerifiedSearchEntries(candidates, null), /Choose a movie or episode/);
});

test("quality classifier normalizes common release tags without claiming inspected resolution", () => {
  assert.equal(classifyReleaseQuality("Movie.4320p.WEB-DL"), "4320p");
  assert.equal(classifyReleaseQuality("Movie.8K.UHD"), "4320p");
  assert.equal(classifyReleaseQuality("Movie.2160p.WEB-DL"), "2160p");
  assert.equal(classifyReleaseQuality("Movie.4K.UHD"), "2160p");
  assert.equal(classifyReleaseQuality("Movie.1440p.WEB-DL"), "1440p");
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

test("Windows release ranking puts the best advertised quality before smaller encodes", () => {
  const ranked = rankSearchEntries([
    { title: "The Odyssey 2026 480p", size: "500 MB", seeds: 80 },
    { title: "The Odyssey 2026 1080p", size: "2 GB", seeds: 12 },
    { title: "The Odyssey 2026 4K UHD", size: "18 GB", seeds: 3 },
    { title: "The Odyssey 2026 1440p", size: "4 GB", seeds: 9 },
    { title: "The Odyssey 2026 WEB-DL", size: "1 GB", seeds: 100 }
  ]);
  assert.deepEqual(ranked.map(item => classifyReleaseQuality(item.title)), ["2160p", "1440p", "1080p", "480p", "unknown"]);
});
