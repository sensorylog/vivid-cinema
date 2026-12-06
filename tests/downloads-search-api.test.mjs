import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../cloudflare/functions/api/downloads/search.js";

const originalFetch = globalThis.fetch;
const hash = letter => letter.repeat(40);
function makeRequest(body, ip = "198.51.100.10", origin = "https://vivid-cinema.pages.dev") {
  return new Request("https://vivid-cinema.pages.dev/api/downloads/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "CF-Connecting-IP": ip,
      ...(origin ? { Origin: origin } : {})
    },
    body: JSON.stringify(body)
  });
}
function response(value) {
  return new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
}

test("download search rejects non-POST and cross-origin requests", async () => {
  const get = await onRequest({ request: new Request("https://vivid-cinema.pages.dev/api/downloads/search") });
  assert.equal(get.status, 405);
  const cross = await onRequest({ request: makeRequest({ mediaType: "movie", title: "The Matrix" }, "198.51.100.11", "https://evil.example") });
  assert.equal(cross.status, 403);
});

test("movie search aggregates Torrentio, YTS, The Pirate Bay and TorrentsCSV", async () => {
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("torrentio.strem.fun")) return response({ streams: [{
      name: "Torrentio 1080p",
      title: "The Matrix 1999 1080p WEB-DL 👤 120 💾 2.1 GB",
      infoHash: hash("a"),
      fileIdx: 0,
      webSeeds: ["https://seed.example/media/", "http://insecure.example/media/", "https://127.0.0.1/private"]
    }] });
    if (url.includes("yts.mx")) return response({ data: { movie: {
      title: "The Matrix", year: 1999,
      torrents: [{ hash: hash("b"), quality: "720p", size_bytes: "1000000000", seeds: 80, peers: 8 }]
    } } });
    if (url.includes("apibay.org")) return response([{ info_hash: hash("c"), name: "The Matrix 1999 480p", seeders: "40", leechers: "3", size: "700000000" }]);
    if (url.includes("torrents-csv.com")) return response([{ infohash: hash("d"), name: "The Matrix 1999 1080p BluRay", seeders: 60, leechers: 5, size_bytes: 2000000000 }]);
    if (url.includes("eztv") || url.includes("nyaa")) return response({ torrents: [] });
    throw new Error("Unexpected source " + url);
  };
  try {
    const result = await onRequest({ request: makeRequest({
      mediaType: "movie", mode: "title", title: "The Matrix", year: "1999", imdbId: "tt0133093"
    }, "198.51.100.12") });
    assert.equal(result.status, 200);
    const payload = await result.json();
    assert.equal(payload.releases.length, 4);
    assert.ok(payload.releases.every(item => item.transport === "auto"));
    assert.ok(payload.releases.find(item => item.provider === "Torrentio").transportCandidates.includes("http-web-seed"));
    assert.deepEqual(payload.releases.find(item => item.provider === "Torrentio").webSeeds, ["https://seed.example/media/"]);
    assert.equal(payload.releases.find(item => item.provider === "Torrentio").fileIdx, 0);
    assert.equal(payload.releases.find(item => item.provider === "YTS").fileIdx, null);
    assert.ok(payload.releases.every(item => item.magnet.startsWith("magnet:?xt=urn:btih:")));
    assert.ok(payload.releases.every(item => item.magnet.includes("tracker.openwebtorrent.com")));
    assert.deepEqual(payload.providers.filter(item => item.ok).map(item => item.name).sort(), ["Library of Congress", "NASA Media Library", "The Pirate Bay", "Torrentio", "TorrentsCSV", "Wikimedia Commons", "YTS"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("TV episode search matches the selected episode and excludes neighboring episodes", async () => {
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("eztvx.to")) return response({ torrents: [
      { hash: hash("e"), filename: "Example Series S02E07 1080p.mkv", seeds: 30, peers: 4, size_bytes: "1000000000" },
      { hash: hash("f"), filename: "Example Series S02E08 1080p.mkv", seeds: 90, peers: 9, size_bytes: "1000000000" }
    ] });
    if (url.includes("torrentio.strem.fun")) return response({ streams: [] });
    if (url.includes("apibay.org") || url.includes("torrents-csv.com")) return response([]);
    if (url.includes("nyaa.si")) return new Response("", { status: 200 });
    if (url.includes("yts.mx")) return response({});
    throw new Error("Unexpected source " + url);
  };
  try {
    const result = await onRequest({ request: makeRequest({
      mediaType: "tv", mode: "episode", title: "Example Series", imdbId: "tt1234567", season: 2, episode: 7
    }, "198.51.100.13") });
    const payload = await result.json();
    assert.equal(payload.releases.length, 1);
    assert.match(payload.releases[0].title, /S02E07/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("season pack search returns packs and rejects individual episodes", async () => {
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("torrentio.strem.fun")) return response({ streams: [{
      name: "Torrentio 1080p",
      title: "Example Series Season 1 Complete 1080p",
      infoHash: hash("a")
    }] });
    if (url.includes("eztvx.to")) return response({ torrents: [
      { hash: hash("b"), filename: "Example Series S01E01 1080p.mkv", seeds: 50 },
      { hash: hash("c"), filename: "Example Series S01E02 1080p.mkv", seeds: 40 }
    ] });
    if (url.includes("apibay.org") || url.includes("torrents-csv.com")) return response([]);
    if (url.includes("nyaa.si")) return new Response("", { status: 200 });
    if (url.includes("yts.mx")) return response({});
    throw new Error("Unexpected source " + url);
  };
  try {
    const result = await onRequest({ request: makeRequest({
      mediaType: "tv", mode: "season", title: "Example Series", imdbId: "tt1234567", season: 1
    }, "198.51.100.14") });
    const payload = await result.json();
    assert.equal(payload.releases.length, 1);
    assert.match(payload.releases[0].title, /Season 1 Complete/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("anime search resolves Nyaa torrent metadata into a browser magnet", async () => {
  const { createHash, webcrypto } = await import("node:crypto");
  if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;
  const info = "d4:name4:test12:piece lengthi16384e6:pieces20:12345678901234567890e";
  const webSeed = "https://seed.example/anime/";
  const torrentBytes = new TextEncoder().encode("d4:info" + info + "8:url-list" + webSeed.length + ":" + webSeed + "e");
  const expectedHash = createHash("sha1").update(info).digest("hex");
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("nyaa.si/?page=rss")) {
      return new Response(
        '<rss><channel><item><title><![CDATA[Example Anime - 07 [1080p]]]></title><link>https://nyaa.si/view/123</link><nyaa:seeders>25</nyaa:seeders><nyaa:leechers>3</nyaa:leechers></item></channel></rss>',
        { status: 200 }
      );
    }
    if (url.includes("nyaa.si/download/123.torrent")) return new Response(torrentBytes, { status: 200 });
    if (url.includes("apibay.org") || url.includes("torrents-csv.com")) return response([]);
    throw new Error("Unexpected source " + url);
  };
  try {
    const result = await onRequest({ request: makeRequest({
      mediaType: "tv", mode: "episode", title: "Example Anime", originalTitle: "Example Anime",
      season: 1, episode: 7, isAnime: true
    }, "198.51.100.15") });
    const payload = await result.json();
    assert.equal(payload.releases.length, 1);
    assert.equal(payload.releases[0].provider, "Nyaa");
    assert.ok(payload.releases[0].magnet.includes("btih:" + expectedHash));
    assert.deepEqual(payload.releases[0].webSeeds, [webSeed]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("one failed indexer does not suppress YTS title-query fallback results", async () => {
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("yts.mx/api/v2/list_movies")) {
      return response({ data: { movies: [{
        title: "The Matrix", year: 1999,
        torrents: [{ hash: hash("d"), quality: "1080p", size_bytes: "1800000000", seeds: 120, peers: 12 }]
      }] } });
    }
    if (url.includes("apibay.org")) throw new Error("Apibay temporarily unavailable");
    if (url.includes("torrents-csv.com")) return response([]);
    throw new Error("Unexpected source " + url);
  };
  try {
    const result = await onRequest({ request: makeRequest({
      mediaType: "movie", mode: "title", title: "The Matrix", year: "1999"
    }, "198.51.100.16") });
    const payload = await result.json();
    assert.equal(result.status, 200);
    assert.equal(payload.releases.length, 1);
    assert.equal(payload.releases[0].provider, "YTS");
    assert.equal(payload.providers.find(item => item.name === "The Pirate Bay").ok, false);
    assert.equal(payload.providers.find(item => item.name === "YTS").ok, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("TV title-only requests are rejected until a season or episode is selected", async () => {
  const result = await onRequest({ request: makeRequest({
    mediaType: "tv", mode: "title", title: "Example Series"
  }, "198.51.100.17") });
  assert.equal(result.status, 400);
});

test("Nyaa RSS info hashes skip the extra torrent-file request", async () => {
  const infoHash = hash("e");
  let torrentFileRequested = false;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("nyaa.si/?page=rss")) {
      return new Response(
        '<rss><channel><item><title><![CDATA[Example Anime - 07 [1080p]]]></title><link>https://nyaa.si/view/123</link><nyaa:infoHash>' + infoHash + '</nyaa:infoHash><nyaa:seeders>25</nyaa:seeders><nyaa:leechers>3</nyaa:leechers></item></channel></rss>',
        { status: 200 }
      );
    }
    if (url.includes("nyaa.si/download/")) {
      torrentFileRequested = true;
      throw new Error("RSS info hash should avoid a torrent-file fetch");
    }
    if (url.includes("apibay.org") || url.includes("torrents-csv.com")) return response([]);
    throw new Error("Unexpected source " + url);
  };
  try {
    const result = await onRequest({ request: makeRequest({
      mediaType: "tv", mode: "episode", title: "Example Anime", originalTitle: "Example Anime",
      season: 1, episode: 7, isAnime: true
    }, "198.51.100.18") });
    const payload = await result.json();
    assert.equal(payload.releases.length, 1);
    assert.ok(payload.releases[0].magnet.includes("btih:" + infoHash));
    assert.equal(torrentFileRequested, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("movie search includes verified direct video files alongside torrent providers", async () => {
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("commons.wikimedia.org/w/api.php")) return response({ query: { pages: {
      91: { pageid: 91, title: "File:Big Buck Bunny 2008 1080p.webm", imageinfo: [{
        url: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Big_Buck_Bunny_1080p.webm",
        descriptionurl: "https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny_1080p.webm",
        mime: "video/webm", mediatype: "VIDEO", size: 123456,
        extmetadata: { LicenseShortName: { value: "CC BY 3.0" }, LicenseUrl: { value: "https://creativecommons.org/licenses/by/3.0/" }, Artist: { value: "Blender Foundation" } }
      }] }
    } } });
    if (url.includes("www.loc.gov/search/")) return response({ results: [] });
    if (url.includes("images-api.nasa.gov/search")) return response({ collection: { items: [] } });
    if (url.includes("yts.mx")) return response({ data: { movies: [] } });
    if (url.includes("apibay.org") || url.includes("torrents-csv.com")) return response([]);
    throw new Error("Unexpected source " + url);
  };
  try {
    const result = await onRequest({ request: makeRequest({ mediaType: "movie", mode: "title", title: "Big Buck Bunny", year: "2008" }, "198.51.100.30") });
    assert.equal(result.status, 200);
    const payload = await result.json();
    assert.equal(payload.releases.length, 1);
    assert.equal(payload.releases[0].sourceType, "direct");
    assert.equal(payload.releases[0].transport, "direct-http");
    assert.equal(payload.releases[0].provider, "Wikimedia Commons");
    assert.equal(payload.releases[0].rightsVerified, true);
    assert.ok(payload.releases[0].downloadUrl.endsWith(".webm"));
    assert.equal(payload.releases[0].magnet, undefined);
  } finally { globalThis.fetch = originalFetch; }
});
