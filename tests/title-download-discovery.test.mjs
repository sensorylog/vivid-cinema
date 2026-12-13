import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTitleDownloadQuery,
  isBrowserCompatibleTorrent,
  isDirectDownload,
  parseReleaseQuality,
  parseReleaseSizeBytes,
  formatReleaseSize,
  rankTitleDownloadResults,
  searchTitleDownloadReleases,
  registerBrowserDownloadProvider,
  getBrowserDownloadProvider,
  matchesTitleDownloadSelection
} from "../scripts/downloads/title-download-discovery.js";

const movie = { id: "603", media_type: "movie", title: "The Matrix", year: "1999" };
const series = { id: "1399", media_type: "tv", title: "Example Series", year: "2011" };

test("movie query includes title and release year", () => {
  assert.equal(buildTitleDownloadQuery({ media: movie }), "The Matrix 1999");
});
test("TV episode query uses the exact SxxExx identity", () => {
  assert.equal(buildTitleDownloadQuery({ media: series, mode: "episode", season: 2, episode: 7 }), "Example Series S02E07");
});
test("TV season pack query is distinct from an individual episode", () => {
  assert.equal(buildTitleDownloadQuery({ media: series, mode: "season", season: 1 }), "Example Series Season 1 Complete");
});
test("invalid season and episode coordinates are rejected", () => {
  assert.throws(() => buildTitleDownloadQuery({ media: series, mode: "episode", season: -1, episode: 2 }));
  assert.throws(() => buildTitleDownloadQuery({ media: series, mode: "episode", season: 1, episode: 1000 }));
});
test("MeGusta EZTV releases are prioritized without excluding other groups or qualities", () => {
  const ranked = rankTitleDownloadResults([
    { id: "other-1080", title: "Example Series S01E02 1080p WEB-DL", sizeBytes: 2_000_000_000, seeds: 50 },
    { id: "megusta-720", title: "Example Series S01E02 720p MeGusta[EZTVx.to]", sizeBytes: 900_000_000, seeds: 2 },
    { id: "megusta-1080", title: "Example Series S01E02 1080p MeGusta[EZTVx.to]", sizeBytes: 1_500_000_000, seeds: 1 }
  ]);
  assert.deepEqual(ranked.shortlist.slice(0, 2).map(item => item.id), ["megusta-1080", "megusta-720"]);
  assert.ok(ranked.ranked.some(item => item.id === "other-1080"), "other release groups remain available");
  const oversized = rankTitleDownloadResults([
    { id: "large-megusta-4k", title: "Example Series S01E02 2160p MeGusta[EZTVx.to]", sizeBytes: 20_000_000_000 },
    { id: "small-other-1080", title: "Example Series S01E02 1080p", sizeBytes: 2_000_000_000 }
  ]);
  assert.equal(oversized.shortlist[0].id, "large-megusta-4k", "large preferred qualities are shown, not filtered out");

  const duplicate = rankTitleDownloadResults([
    { id: "other-hash", infoHash: "samehash", title: "Example Series S01E02 1080p", seeds: 100 },
    { id: "megusta-hash", infoHash: "samehash", title: "Example Series S01E02 1080p MeGusta[EZTVx.to]", seeds: 1 }
  ]);
  assert.match(duplicate.ranked[0].title, /MeGusta/i, "deduplication preserves the preferred release identity");

});
test("a live source outranks a preferred release group with no reported activity", () => {
  const ranked = rankTitleDownloadResults([
    { id: "inactive-megusta", title: "Example Series S01E02 1080p MeGusta[EZTVx.to]", seeds: 0, peers: 0 },
    { id: "active-other", title: "Example Series S01E02 720p WEB-DL", seeds: 3, peers: 1 }
  ]);
  assert.equal(ranked.shortlist[0].id, "active-other");
});

test("reported swarm activity outranks a higher-quality release with no reported seeders or leechers", () => {
  const ranked = rankTitleDownloadResults([
    { id: "dead-4k", title: "Example Film 2160p UHD", seeds: 0, peers: 0, sizeBytes: 8_000_000_000 },
    { id: "live-720", title: "Example Film 720p WEB-DL", seeds: 12, peers: 4, sizeBytes: 1_200_000_000 },
    { id: "unknown-1080", title: "Example Film 1080p WEB-DL", sizeBytes: 2_000_000_000 }
  ]);
  assert.deepEqual(ranked.shortlist.slice(0, 3).map(item => item.id), ["live-720", "unknown-1080", "dead-4k"]);
});

test("compatible H.264 AVC outranks higher-resolution HEVC when swarm activity is comparable", () => {
  const ranked = rankTitleDownloadResults([
    { id: "hevc-1080", title: "Example Film 1080p WEB-DL HEVC x265 10bit", seeds: 20, peers: 8, sizeBytes: 3_000_000_000 },
    { id: "avc-720", title: "Example Film 720p WEB-DL H.264 x264", seeds: 8, peers: 3, sizeBytes: 1_400_000_000 },
    { id: "avc-1080", title: "Example Film 1080p WEB-DL AVC", seeds: 5, peers: 2, sizeBytes: 2_000_000_000 }
  ]);
  assert.deepEqual(ranked.ranked.slice(0, 3).map(item => item.id), ["avc-1080", "avc-720", "hevc-1080"]);
});

test("quality is parsed from the release title", () => {
  assert.equal(parseReleaseQuality("Example.Movie.2160p.WEB-DL"), "4K");
  assert.equal(parseReleaseQuality("Example.Series.S01E02.1080p"), "1080p");
  assert.equal(parseReleaseQuality("Example release"), "Unspecified");
});
test("browser compatibility accepts automatic and legacy WebRTC transport labels", () => {
  const source = { transport: "webtorrent-webrtc", magnet: "magnet:?xt=urn:btih:abc" };
  assert.equal(isBrowserCompatibleTorrent(source), true);
  assert.equal(isBrowserCompatibleTorrent({ ...source, transport: "auto" }), true);
  assert.equal(isBrowserCompatibleTorrent({ ...source, transport: "tcp-udp" }), false);
  assert.equal(isBrowserCompatibleTorrent({ ...source, magnet: "https://example.test/file" }), false);
  assert.equal(isBrowserCompatibleTorrent({ transport: "webtorrent-webrtc", magnet: "" }), false);
});
test("missing browser engine fails clearly", async () => {
  await assert.rejects(searchTitleDownloadReleases(null, { media: movie }), error => error.code === "DOWNLOAD_ENGINE_UNAVAILABLE");
});
test("provider results are normalized and mismatched releases are filtered", async () => {
  const provider = { search: async () => [
    { id: "ok", title: "The Matrix 1999 1080p", transport: "auto", magnet: "magnet:?xt=urn:btih:abc", seeds: 4, sizeBytes: 1000 },
    { id: "wrong-title", title: "The Matrix Reloaded 2003 4K", transport: "webtorrent-webrtc", magnet: "magnet:?xt=urn:btih:def" },
    { id: "unsupported", title: "The Matrix 1999 4K", transport: "tcp-udp", magnet: "magnet:?xt=urn:btih:ghi" }
  ] };
  const results = await searchTitleDownloadReleases(provider, { media: movie });
  assert.equal(results.length, 1);
  assert.equal(results[0].id, "ok");
  assert.equal(results[0].quality, "1080p");
  assert.equal(results[0].sizeBytes, 1000);
  assert.equal(results[0].fileIdx, null);
  assert.equal(isBrowserCompatibleTorrent(results[0]), true);
});
test("release normalization preserves safe HTTPS web seeds and supported transport candidates", async () => {
  const provider = { search: async () => [{
    id: "seeded", title: "The Matrix 1999 1080p", transport: "auto",
    magnet: "magnet:?xt=urn:btih:abc", webSeeds: [
      "https://cdn.example.test/movie.mp4",
      "http://insecure.example.test/movie.mp4",
      "https://user:pass@example.test/movie.mp4"
    ],
    transportCandidates: ["hybrid-bridge", "http-web-seed", "webtorrent-webrtc", "unknown"]
  }] };
  const [release] = await searchTitleDownloadReleases(provider, { media: movie });
  assert.deepEqual(release.webSeeds, ["https://cdn.example.test/movie.mp4"]);
  assert.deepEqual(release.transportCandidates, ["hybrid-bridge", "http-web-seed", "webtorrent-webrtc"]);
});

test("browser search passes season, episode and IMDb identity to the multi-source engine", async () => {
  let received;
  const provider = { search: async input => { received = input; return []; } };
  await searchTitleDownloadReleases(provider, {
    media: series, mode: "episode", season: 3, episode: 9, imdbId: "tt1234567", isAnime: true
  });
  assert.equal(received.query, "Example Series S03E09");
  assert.equal(received.imdbId, "tt1234567");
  assert.equal(received.isAnime, true);
});
test("browser provider registration requires discovery and transfer", () => {
  assert.throws(() => registerBrowserDownloadProvider({ search() {} }));
  const provider = { search() {}, start() {} };
  const unregister = registerBrowserDownloadProvider(provider);
  assert.equal(getBrowserDownloadProvider(), provider);
  unregister();
  assert.equal(getBrowserDownloadProvider(), null);
});
test("release matching rejects the wrong episode and accepts a complete season pack", () => {
  assert.equal(matchesTitleDownloadSelection({ media: series, mode: "episode", season: 2, episode: 7 }, { title: "Example Series S02E07 1080p" }), true);
  assert.equal(matchesTitleDownloadSelection({ media: series, mode: "episode", season: 2, episode: 7 }, { title: "Example Series S02E08 1080p" }), false);
  assert.equal(matchesTitleDownloadSelection({ media: series, mode: "season", season: 1 }, { title: "Example Series Season 1 Complete 1080p" }), true);
  assert.equal(matchesTitleDownloadSelection({ media: series, mode: "season", season: 1 }, { title: "Example Series S1 Complete 1080p" }), true);
  assert.equal(matchesTitleDownloadSelection({ media: series, mode: "season", season: 1 }, { title: "Example Series S01E02 1080p" }), false);
});

test("anime release matching supports numbered episodes and rejects a different explicit season", () => {
  const anime = { ...series, isAnime: true };
  assert.equal(matchesTitleDownloadSelection({ media: anime, mode: "episode", season: 1, episode: 7 }, { title: "Example Series - 07 [1080p]" }), true);
  assert.equal(matchesTitleDownloadSelection({ media: anime, mode: "episode", season: 1, episode: 7 }, { title: "Example Series - 08 [1080p]" }), false);
  assert.equal(matchesTitleDownloadSelection({ media: anime, mode: "episode", season: 2, episode: 7 }, { title: "Example Series - 07 [1080p]" }), false);
  assert.equal(matchesTitleDownloadSelection({ media: anime, mode: "episode", season: 2, episode: 7 }, { title: "Example Series S02E07 [1080p]" }), true);
  assert.equal(matchesTitleDownloadSelection({ media: anime, mode: "season", season: 1 }, { title: "Example Series Season 1 Batch 1080p" }), true);
  assert.equal(matchesTitleDownloadSelection({ media: anime, mode: "season", season: 1 }, { title: "Example Series Season 2 Batch 1080p" }), false);
  assert.equal(matchesTitleDownloadSelection({ media: anime, mode: "season", season: 2 }, { title: "Example Series Batch 1080p" }), false);
  assert.equal(matchesTitleDownloadSelection({ media: anime, mode: "season", season: 2 }, { title: "Example Series Season 2 Batch 1080p" }), true);
});

test("anime movie matching tolerates alternate release titles but still checks year", () => {
  const animeMovie = { ...movie, title: "Your Name", year: "2016", isAnime: true, originalTitle: "Kimi no Na wa" };
  assert.equal(matchesTitleDownloadSelection({ media: animeMovie, mode: "title" }, { title: "Your Name 2016 1080p" }), true);
  assert.equal(matchesTitleDownloadSelection({ media: animeMovie, mode: "title" }, { title: "Your Name 2017 1080p" }), false);
});

test("release matching accepts the original title when localized names differ", () => {
  const localized = { ...series, originalTitle: "Original Series Name" };
  assert.equal(matchesTitleDownloadSelection({ media: localized, mode: "episode", season: 2, episode: 7 }, { title: "Original Series Name S02E07 1080p" }), true);
  assert.equal(matchesTitleDownloadSelection({ media: localized, mode: "season", season: 1 }, { title: "Original Series Name Season 1 Complete 1080p" }), true);
});


test("direct licensed HTTPS video results are accepted without a magnet", async () => {
  const provider = { search: async () => [{
    id: "commons:1", title: "Big Buck Bunny 2008 1080p.webm", provider: "Wikimedia Commons",
    sourceType: "direct", transport: "direct-http",
    downloadUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Big_Buck_Bunny.webm",
    sourcePage: "https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny.webm",
    filename: "Big Buck Bunny 1080p.webm", sizeBytes: 123456, format: "video/webm",
    license: "CC BY 3.0", attribution: "Blender Foundation", rightsVerified: true
  }] };
  const results = await searchTitleDownloadReleases(provider, { media: { ...movie, title: "Big Buck Bunny", year: "2008" } });
  assert.equal(results.length, 1);
  assert.equal(results[0].sourceType, "direct");
  assert.equal(results[0].magnet, "");
  assert.equal(isDirectDownload(results[0]), true);
});

test("direct download validation rejects unknown hosts and unverified rights", () => {
  const valid = { sourceType: "direct", transport: "direct-http", rightsVerified: true, license: "CC BY 4.0", attribution: "Creator", downloadUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a0/video.mp4", sourcePage: "https://commons.wikimedia.org/wiki/File:video.mp4" };
  assert.equal(isDirectDownload(valid), true);
  assert.equal(isDirectDownload({ ...valid, downloadUrl: "https://unknown.example/video.mp4" }), false);
  assert.equal(isDirectDownload({ ...valid, rightsVerified: false }), false);
  assert.equal(isDirectDownload({ ...valid, downloadUrl: "http://upload.wikimedia.org/video.mp4" }), false);
});


test("verified direct files may omit the year but cannot contradict the catalogue year", async () => {
  const provider = { search: async () => [
    { id: "commons:yearless", title: "Open Film 1080p.mp4", provider: "Wikimedia Commons", sourceType: "direct", transport: "direct-http",
      downloadUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Open_Film.mp4",
      sourcePage: "https://commons.wikimedia.org/wiki/File:Open_Film.mp4", filename: "Open Film.mp4",
      license: "CC BY 4.0", attribution: "Creator", rightsVerified: true },
    { id: "commons:wrong-year", title: "Open Film 2021 1080p.mp4", provider: "Wikimedia Commons", sourceType: "direct", transport: "direct-http",
      downloadUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Open_Film_2021.mp4",
      sourcePage: "https://commons.wikimedia.org/wiki/File:Open_Film_2021.mp4", filename: "Open Film 2021.mp4",
      license: "CC BY 4.0", attribution: "Creator", rightsVerified: true }
  ] };
  const results = await searchTitleDownloadReleases(provider, { media: { ...movie, title: "Open Film", year: "2020" } });
  assert.equal(results.length, 1);
  assert.equal(results[0].id, "commons:yearless");
});

test("direct downloads recognize MKV and lower/higher common quality labels", () => {
  const source = {
    sourceType: "direct", transport: "direct-http", rightsVerified: true,
    license: "CC BY-ND 4.0", attribution: "Creator",
    downloadUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Open_Film_360p.mkv",
    sourcePage: "https://commons.wikimedia.org/wiki/File:Open_Film_360p.mkv"
  };
  assert.equal(isDirectDownload(source), true);
  assert.equal(parseReleaseQuality("Open Film 360p.mkv"), "360p");
  assert.equal(parseReleaseQuality("Open Film 1440p.mp4"), "1440p");
});

test("file sizes parse reported units and render readable labels", () => {
  assert.equal(parseReleaseSizeBytes("44 GB"), 44 * 1024 ** 3);
  assert.equal(parseReleaseSizeBytes("1.5 GiB"), Math.floor(1.5 * 1024 ** 3));
  assert.equal(parseReleaseSizeBytes("850 MB"), 850 * 1024 ** 2);
  assert.equal(parseReleaseSizeBytes("unknown"), 0);
  assert.equal(formatReleaseSize(2 * 1024 ** 3), "2 GB");
});

test("the first five follow release ranking while every result remains expandable", () => {
  const normal = Array.from({ length: 5 }, (_, index) => ({
    id: "normal-" + index, title: "Example Film 2026 1080p WEB-DL " + index,
    size: (900 + index * 100) + " MB", seeds: 10 - index
  }));
  const huge = Array.from({ length: 50 }, (_, index) => ({
    id: "huge-" + index, title: "Example Film 2026 4K UHD " + index,
    size: (44 + index) + " GB", seeds: 100 - index
  }));
  const result = rankTitleDownloadResults([...normal, ...huge]);
  assert.equal(result.ranked.length, 55);
  assert.equal(result.shortlist.length, 5);
  assert.equal(result.hiddenCount, 50);
  assert.equal(result.largeCount, 50);
  assert.ok(result.shortlist.every(item => item.sizeBytes >= 44 * 1024 ** 3));
  assert.equal(result.shortlist[0].id, "huge-0");
  assert.ok(result.ranked.some(item => item.sizeBytes >= 44 * 1024 ** 3));
});

test("same hash mirrors collapse and preserve the strongest swarm and provider names", () => {
  const result = rankTitleDownloadResults([
    { title: "Example Film 2026 720p", infoHash: "abc123", provider: "Alpha", size: "1 GB", seeds: 4 },
    { title: "Example Film 2026 720p", infoHash: "ABC123", provider: "Beta", size: "1 GB", seeds: 12 }
  ]);
  assert.equal(result.ranked.length, 1);
  assert.equal(result.ranked[0].seeds, 12);
  assert.match(result.ranked[0].provider, /Alpha/);
  assert.match(result.ranked[0].provider, /Beta/);
});
