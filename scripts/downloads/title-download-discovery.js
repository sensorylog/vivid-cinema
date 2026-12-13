import { matchesSelectedRelease } from "./release-matcher.js";

const QUALITY_PATTERNS = [
  ["4K", /(?:\b2160p\b|\b4k\b|\buhd\b)/i],
  ["1440p", /\b1440p\b/i],
  ["1080p", /\b1080p\b/i],
  ["720p", /\b720p\b/i],
  ["480p", /\b480p\b/i],
  ["360p", /\b360p\b/i]
];

export function buildTitleDownloadQuery({ media, mode = "title", season = null, episode = null } = {}) {
  if (!media || !["movie", "tv"].includes(media.media_type)) throw new TypeError("A movie or TV title is required.");
  const title = String(media.title || "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
  if (!title) throw new TypeError("A title is required.");
  const year = String(media.year || "").match(/^\d{4}$/)?.[0] || "";
  if (media.media_type === "movie") {
    if (mode !== "title") throw new TypeError("Movie downloads use title search.");
    return [title, year].filter(Boolean).join(" ");
  }
  const s = Number(season);
  if (!Number.isInteger(s) || s < 0 || s > 99) throw new TypeError("Choose a valid season.");
  if (mode === "season") return title + " Season " + s + " Complete";
  if (mode === "episode") {
    const e = Number(episode);
    if (!Number.isInteger(e) || e < 0 || e > 999) throw new TypeError("Choose a valid episode.");
    return title + " S" + String(s).padStart(2, "0") + "E" + String(e).padStart(2, "0");
  }
  throw new TypeError("Choose an episode or a complete season.");
}

export function matchesTitleDownloadSelection(request, result) {
  const { media, mode = "title", season = null, episode = null } = request || {};
  if (!media || !result || typeof result.title !== "string") return false;
  if (media.media_type === "movie") {
    if (mode !== "title") return false;
    if (!media.isAnime) return Boolean(matchesSelectedRelease(media, result) || (media.originalTitle && matchesSelectedRelease({ ...media, title: media.originalTitle }, result)));
    const releaseTitle = result.title.toLowerCase();
    const candidateWords = [media.title, media.originalTitle]
      .flatMap(value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/))
      .filter(word => word.length >= 4);
    const titleMatches = result.provider === "Nyaa" || candidateWords.some(word => releaseTitle.includes(word));
    const year = String(media.year || "");
    const releaseYear = releaseTitle.match(/\b(?:19|20)\d{2}\b/)?.[0];
    return titleMatches && (!releaseYear || !year || releaseYear === year) &&
      !/\bs\d{1,2}e\d{1,3}\b|\b\d{1,2}x\d{1,3}\b/i.test(releaseTitle);
  }
  if (media.isAnime) {
    const releaseTitle = result.title.toLowerCase();
    if (mode === "season") {
      const seasonNumber = Number(season);
      const explicitSeason = /\bseason[ ._-]*\d+|\bs\d{1,2}\b/i.test(releaseTitle);
      const selectedSeason = new RegExp("\\b(?:season[ ._-]*0?" + seasonNumber + "|s0?" + seasonNumber + ")\\b", "i");
      return /\b(?:batch|complete|full|collection|pack)\b/i.test(releaseTitle) &&
        (!explicitSeason || selectedSeason.test(releaseTitle)) &&
        (seasonNumber <= 1 || explicitSeason) &&
        !/\bs\d{1,2}e\d{1,3}\b|\b\d{1,2}x\d{1,3}\b/i.test(releaseTitle);
    }
    if (mode === "episode") {
      const s = Number(season), e = Number(episode);
      const exactCoordinates = new RegExp("\\bs0?" + s + "e0?" + e + "\\b|\\b" + s + "x0?" + e + "\\b", "i");
      if (exactCoordinates.test(releaseTitle)) return true;
      const explicitSeason = new RegExp("\\b(?:season[ ._-]*0?" + s + "|s0?" + s + "|part[ ._-]*0?" + s + ")\\b", "i");
      return (s <= 1 || explicitSeason.test(releaseTitle)) &&
        new RegExp("(?:^|[ ._-])0?" + e + "(?:[ ._-]|$)", "i").test(releaseTitle);
    }
    return false;
  }
  if (mode === "episode") {
    const selected = { ...media, season: Number(season), episode: Number(episode) };
    return Boolean(matchesSelectedRelease(selected, result) ||
      (media.originalTitle && matchesSelectedRelease({ ...selected, title: media.originalTitle }, result)));
  }
  if (mode !== "season") return false;
  const titleCandidates = [media.title, media.originalTitle]
    .map(value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean))
    .filter(words => words.length > 0);
  const releaseWords = result.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/);
  const titleMatches = titleCandidates.some(titleWords =>
    releaseWords.some((_, index) => titleWords.every((word, offset) => releaseWords[index + offset] === word))
  );
  const seasonNumber = Number(season);
  const seasonMarker = new RegExp("\\bseason[ ._-]*0?" + seasonNumber + "\\b|\\bs0?" + seasonNumber + "(?:[ ._-]|$)", "i");
  const packMarker = /\b(?:complete|full|batch|pack|collection)\b/i.test(result.title);
  const episodeMarker = /\bs\d{1,2}e\d{1,3}\b|\b\d{1,2}x\d{1,3}\b/i.test(result.title);
  return titleMatches && Number.isInteger(seasonNumber) && seasonNumber >= 0 && seasonMarker.test(result.title) && packMarker && !episodeMarker;
}

export function parseReleaseQuality(value) {
  const title = String(value || "");
  return QUALITY_PATTERNS.find(([, pattern]) => pattern.test(title))?.[0] || "Unspecified";
}

export function parseReleaseCodec(value) {
  const title = String(value || "");
  if (/\b(?:x264|h\.?264|h264|avc)\b/i.test(title)) return "H.264 / AVC";
  if (/\b(?:x265|h\.?265|h265|hevc|10[- ]?bit)\b/i.test(title)) return "HEVC / H.265";
  if (/\bav1\b/i.test(title)) return "AV1";
  if (/\bvp9\b/i.test(title)) return "VP9";
  return "Unknown";
}

const RESULT_QUALITY_RANK = Object.freeze({ "4K": 6, "1440p": 5, "1080p": 4, "720p": 3, "480p": 2, "360p": 1, "Unspecified": 0 });
const RESULT_CODEC_RANK = Object.freeze({ "H.264 / AVC": 4, "HEVC / H.265": 3, "VP9": 2, "AV1": 1, "Unknown": 0 });
const LARGE_RELEASE_BYTES = 15 * 1024 ** 3;
const RESULT_SHORTLIST_LIMIT = 5;

export function parseReleaseSizeBytes(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.floor(value);
  const match = String(value ?? "").trim().replace(/,/g, "").match(/^([0-9]+(?:\.[0-9]+)?)\s*(B|KB|KIB|MB|MIB|GB|GIB|TB|TIB)?$/i);
  if (!match) return 0;
  const amount = Number(match[1]);
  const unit = String(match[2] || "B").toUpperCase();
  const powers = { B: 1, KB: 1024, KIB: 1024, MB: 1024 ** 2, MIB: 1024 ** 2, GB: 1024 ** 3, GIB: 1024 ** 3, TB: 1024 ** 4, TIB: 1024 ** 4 };
  return Number.isFinite(amount) && amount > 0 ? Math.floor(amount * powers[unit]) : 0;
}

export function formatReleaseSize(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "Size unknown";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = value >= 1024 ** 4 ? 4 : value >= 1024 ** 3 ? 3 : value >= 1024 ** 2 ? 2 : value >= 1024 ? 1 : 0;
  const amount = value / (1024 ** index);
  return (amount >= 10 ? amount.toFixed(1) : amount.toFixed(2)).replace(/\.?0+$/, "") + " " + units[index];
}

/** Collapse mirrors and rank only by explicit resolution tags and reported size. */
function isPreferredTitleDownloadRelease(item) {
  const identity = String(item?.title || "") + " " + String(item?.provider || "");
  return /megusta/i.test(identity) && /eztv/i.test(identity);
}

export function rankTitleDownloadResults(results) {
  const unique = new Map();
  for (const source of Array.isArray(results) ? results : []) {
    if (!source || !String(source.title || "").trim()) continue;
    const title = String(source.title).trim();
    const sizeBytes = Number(source.sizeBytes) > 0 ? Number(source.sizeBytes) : parseReleaseSizeBytes(source.size);
    const infoHash = String(source.infoHash || source.info_hash || "").toLowerCase();
    const identity = infoHash ? "hash:" + infoHash : "release:" + title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() + "|" + sizeBytes;
    const swarmReported = source.swarmReported === true ||
      (source.swarmReported !== false && ["seeds", "seeders", "peers", "leechers"].some(key => source[key] !== undefined && source[key] !== null && source[key] !== ""));
    const seedCount = Math.max(0, Number(source.seeds ?? source.seeders) || 0);
    const peerCount = Math.max(0, Number(source.peers ?? source.leechers) || 0);
    const candidate = {
      ...source, sizeBytes, quality: parseReleaseQuality(title),
      codec: source.codec || parseReleaseCodec(title),
      sizeLabel: formatReleaseSize(sizeBytes),
      swarmReported, swarmActive: seedCount + peerCount > 0,
      seeds: seedCount, peers: peerCount
    };
    const current = unique.get(identity);
    if (!current) unique.set(identity, candidate);
    else {
      const preferred = isPreferredTitleDownloadRelease(candidate) !== isPreferredTitleDownloadRelease(current)
        ? (isPreferredTitleDownloadRelease(candidate) ? candidate : current)
        : ((Number(candidate.seeds) || 0) > (Number(current.seeds) || 0) ? candidate : current);
      const providers = [...new Set([current.provider, candidate.provider].filter(Boolean))];
      const seeds = Math.max(Number(current.seeds) || 0, Number(candidate.seeds) || 0);
      const peers = Math.max(Number(current.peers) || 0, Number(candidate.peers) || 0);
      unique.set(identity, {
        ...preferred, provider: providers.join(" · "), seeds, peers,
        swarmReported: current.swarmReported || candidate.swarmReported,
        swarmActive: seeds + peers > 0
      });
    }
  }
  const ranked = [...unique.values()].sort((a, b) =>
    // Live sources first; unknown swarm data next; explicitly inactive last.
    Number(b.swarmActive) - Number(a.swarmActive) ||
    Number(a.swarmReported && !a.swarmActive) - Number(b.swarmReported && !b.swarmActive) ||
    // Keep the established EZTV/MeGusta preference among live/unknown sources.
    Number(isPreferredTitleDownloadRelease(b)) - Number(isPreferredTitleDownloadRelease(a)) ||
    // Prefer the broadly supported AVC format before resolution.
    (RESULT_CODEC_RANK[b.codec] || 0) - (RESULT_CODEC_RANK[a.codec] || 0) ||
    (RESULT_QUALITY_RANK[b.quality] || 0) - (RESULT_QUALITY_RANK[a.quality] || 0) ||
    (Number(b.seeds) || 0) - (Number(a.seeds) || 0) ||
    (Number(b.peers) || 0) - (Number(a.peers) || 0) ||
    (a.sizeBytes || Number.MAX_SAFE_INTEGER) - (b.sizeBytes || Number.MAX_SAFE_INTEGER)
  );
  // Keep every quality and file size eligible for the first five; large files are labeled, not hidden.
  const shortlist = ranked.slice(0, RESULT_SHORTLIST_LIMIT);
  return {
    ranked,
    shortlist,
    hiddenCount: Math.max(0, ranked.length - shortlist.length),
    largeCount: ranked.filter(item => item.sizeBytes > LARGE_RELEASE_BYTES).length
  };
}

/** Accept the API's automatic transport label as well as its legacy browser label. */
export function isBrowserCompatibleTorrent(source) {
  return Boolean(source &&
    ["auto", "webtorrent-webrtc"].includes(source.transport) &&
    typeof source.magnet === "string" &&
    /^magnet:\?/i.test(source.magnet));
}

const DIRECT_DOWNLOAD_HOSTS = new Set(["upload.wikimedia.org", "images-assets.nasa.gov", "tile.loc.gov", "d34w7g4gy10iej.cloudfront.net"]);
const DIRECT_SOURCE_PAGE_HOSTS = new Set(["commons.wikimedia.org", "images.nasa.gov", "www.loc.gov", "www.dvidshub.net"]);

export function isDirectDownload(source) {
  if (!source || source.sourceType !== "direct" || source.transport !== "direct-http" ||
      source.rightsVerified !== true || !String(source.license || "").trim() ||
      !String(source.attribution || "").trim()) return false;
  try {
    const file = new URL(source.downloadUrl);
    const page = new URL(source.sourcePage);
    return file.protocol === "https:" && !file.username && !file.password && !file.port &&
      DIRECT_DOWNLOAD_HOSTS.has(file.hostname) && /\.(?:mp4|m4v|webm|ogv|mov|mkv|avi|mpg|mpeg|m2ts)$/i.test(file.pathname) &&
      page.protocol === "https:" && DIRECT_SOURCE_PAGE_HOSTS.has(page.hostname);
  } catch {
    return false;
  }
}

export async function searchTitleDownloadReleases(provider, request) {
  if (!provider || typeof provider.search !== "function") {
    const error = new Error("The browser torrent engine is unavailable in this browser.");
    error.code = "DOWNLOAD_ENGINE_UNAVAILABLE";
    throw error;
  }
  const query = buildTitleDownloadQuery(request);
  const results = await provider.search({
    query,
    media: request.media,
    mode: request.mode,
    season: request.season,
    episode: request.episode,
    imdbId: request.imdbId || "",
    isAnime: request.isAnime === true,
    signal: request.signal
  });
  return (Array.isArray(results) ? results : [])
    .filter(source => (isBrowserCompatibleTorrent(source) || isDirectDownload(source)) && matchesTitleDownloadSelection(request, source))
    .map((source, index) => {
      const direct = isDirectDownload(source);
      return ({
      id: String(source.id || "release-" + index).slice(0, 128),
      title: String(source.title || "").slice(0, 300),
      provider: String(source.provider || "Torrent source").slice(0, 80),
      seeds: Math.max(0, Number(source.seeds) || 0),
      peers: Math.max(0, Number(source.peers) || 0),
      swarmReported: source.swarmReported === true ||
        (source.swarmReported !== false && ["seeds", "seeders", "peers", "leechers"].some(key => source[key] !== undefined && source[key] !== null && source[key] !== "")),
      size: String(source.size || "").slice(0, 40),
      sizeBytes: Math.max(0, Number(source.sizeBytes) || 0),
      quality: parseReleaseQuality(source.title),
      codec: parseReleaseCodec(source.title),
      transport: source.transport,
      fileIdx: source.fileIdx !== null && source.fileIdx !== undefined && source.fileIdx !== "" && Number.isInteger(Number(source.fileIdx)) ? Number(source.fileIdx) : null,
      infoHash: String(source.infoHash || "").slice(0, 64),
      magnet: direct ? "" : source.magnet,
      // Preserve torrent transport metadata as well as direct-file metadata.
      webSeeds: [...new Set((Array.isArray(source.webSeeds) ? source.webSeeds : []).filter(value => {
        try {
          const url = new URL(String(value));
          return url.protocol === "https:" && !url.username && !url.password &&
            url.hostname && url.hostname !== "localhost" && !url.hostname.endsWith(".local");
        } catch { return false; }
      }))].slice(0, 8),
      transportCandidates: Array.isArray(source.transportCandidates)
        ? source.transportCandidates.filter(value => ["hybrid-bridge", "http-web-seed", "webtorrent-webrtc"].includes(value)).slice(0, 3)
        : ["hybrid-bridge", "webtorrent-webrtc"],
      sourceType: direct ? "direct" : "torrent",
      downloadUrl: direct ? source.downloadUrl : "",
      sourcePage: direct ? source.sourcePage : "",
      filename: direct ? String(source.filename || source.title || "").slice(0, 180) : "",
      format: direct ? String(source.format || "").slice(0, 80) : "",
      license: direct ? String(source.license || "").slice(0, 120) : "",
      licenseUrl: direct ? String(source.licenseUrl || "").slice(0, 500) : "",
      attribution: direct ? String(source.attribution || "").slice(0, 240) : "",
      rightsVerified: direct
    });
    })
    .filter(result => result.title);
}

let browserDownloadProvider = null;

export function registerBrowserDownloadProvider(provider) {
  if (!provider || typeof provider.search !== "function" || typeof provider.start !== "function") {
    throw new TypeError("A browser download provider must implement search() and start().");
  }
  browserDownloadProvider = provider;
  return () => {
    if (browserDownloadProvider === provider) browserDownloadProvider = null;
  };
}
export function getBrowserDownloadProvider() {
  return browserDownloadProvider;
}
