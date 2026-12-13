import { searchWikimediaCommons, searchLibraryOfCongress, searchNasaMedia, searchDvidsMedia } from "../../_shared/download-direct-sources.js";
const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "public, max-age=45, stale-while-revalidate=90",
  "X-Content-Type-Options": "nosniff"
};
const WSS_TRACKERS = [
  "wss://tracker.openwebtorrent.com",
  "wss://tracker.webtorrent.dev",
  "wss://tracker.novage.com.ua"
];
const MAX_RESULTS = 60;
const requestWindows = new Map();
async function mapLimit(items, limit, mapper) {
  const output = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      try { output[index] = { status: "fulfilled", value: await mapper(items[index], index) }; }
      catch (reason) { output[index] = { status: "rejected", reason }; }
    }
  }));
  return output;
}

function json(status, payload, headers = {}) {
  return new Response(JSON.stringify(payload), { status, headers: { ...JSON_HEADERS, ...headers } });
}
function cleanText(value, max = 220) {
  return String(value ?? "")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
function imdbNumber(value) {
  const match = /^tt(\d{7,10})$/i.exec(String(value || ""));
  return match ? match[1] : "";
}
function validHash(value) {
  const hash = String(value || "").trim();
  return /^[a-f0-9]{40}$/i.test(hash) || /^[a-z2-7]{32}$/i.test(hash);
}
function magnetFor(hash, title, supplied = "") {
  const trackers = [...WSS_TRACKERS];
  let magnet = String(supplied || "").trim();
  if (!/^magnet:\?/i.test(magnet)) {
    if (!validHash(hash)) return "";
    magnet = "magnet:?xt=urn:btih:" + hash + "&dn=" + encodeURIComponent(cleanText(title, 160));
  }
  if (!/xt=urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})/i.test(magnet)) return "";
  for (const tracker of trackers) {
    if (!magnet.toLowerCase().includes(encodeURIComponent(tracker).toLowerCase())) {
      magnet += "&tr=" + encodeURIComponent(tracker);
    }
  }
  return magnet;
}
function parseSize(value) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.floor(value));
  const text = String(value || "").trim();
  if (/^\d+$/.test(text)) return Number(text);
  const match = /([\d.]+)\s*(B|KB|MB|GB|TB)/i.exec(text);
  if (!match) return 0;
  const power = { B: 0, KB: 1, MB: 2, GB: 3, TB: 4 }[match[2].toUpperCase()];
  return Math.floor(Number(match[1]) * (1024 ** power));
}
function normalizeTorrent(item, provider, titleOverride = "") {
  const title = cleanText(titleOverride || item?.title || item?.filename || item?.name || item?.description);
  const hash = String(item?.infoHash || item?.infohash || item?.hash || "").trim();
  const suppliedMagnet = item?.magnet || item?.magnet_url || item?.magnetUrl || "";
  const magnet = magnetFor(hash, title, suppliedMagnet);
  if (!title || !magnet) return null;
  const swarmReported = [item?.seeds, item?.seeders, item?.seed, item?.peers, item?.leechers]
    .some(value => value !== undefined && value !== null && value !== "");
  const seeds = Math.max(0, Number(item?.seeds ?? item?.seeders ?? item?.seed ?? 0) || 0);
  const peers = Math.max(0, Number(item?.peers ?? item?.leechers ?? 0) || 0);
  const sizeBytes = parseSize(item?.sizeBytes ?? item?.size_bytes ?? item?.size);
  const rawFileIdx = item?.fileIdx ?? item?.file_idx;
  const fileIdx = rawFileIdx !== null && rawFileIdx !== undefined && rawFileIdx !== "" && Number.isInteger(Number(rawFileIdx))
    ? Number(rawFileIdx)
    : null;
  const suppliedWebSeeds = [
    ...(Array.isArray(item?.webSeeds) ? item.webSeeds : Array.isArray(item?.urlList) ? item.urlList : []),
    ...(() => { try { return new URLSearchParams(String(magnet).split("?")[1] || "").getAll("ws"); } catch { return []; } })()
  ];
  const webSeeds = [...new Set(suppliedWebSeeds.map(value => {
    try {
      const url = new URL(String(value));
      if (url.protocol !== "https:" || url.username || url.password || !url.hostname ||
          url.hostname === "localhost" || url.hostname.endsWith(".local") || url.hostname.startsWith("[") ||
          /^(?:127\.|10\.|192\.168\.|169\.254\.)/.test(url.hostname) ||
          /^172\.(?:1[6-9]|2\d|3[01])\./.test(url.hostname)) return "";
      return url.href;
    } catch { return ""; }
  }).filter(Boolean))].slice(0, 8);
  return {
    id: hash || magnet.slice(0, 120),
    title,
    provider,
    seeds,
    peers,
    swarmReported,
    sizeBytes,
    size: sizeBytes ? formatSize(sizeBytes) : "",
    quality: quality(title),
    codec: videoCodec(title),
    magnet,
    transport: "auto",
    transportCandidates: webSeeds.length
      ? ["hybrid-bridge", "http-web-seed", "webtorrent-webrtc"]
      : ["hybrid-bridge", "webtorrent-webrtc"],
    webSeeds,
    fileIdx,
    infoHash: hash || "",
    sourceType: "torrent"
  };
}
function formatSize(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes, index = 0;
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1; }
  return value.toFixed(1) + " " + units[index];
}
function quality(value) {
  const title = String(value || "");
  if (/\b(?:2160p|4k|uhd)\b/i.test(title)) return "4K";
  if (/\b1080p\b/i.test(title)) return "1080p";
  if (/\b720p\b/i.test(title)) return "720p";
  if (/\b480p\b/i.test(title)) return "480p";
  return "Unspecified";
}
function videoCodec(value) {
  const title = String(value || "");
  if (/\b(?:x264|h\.?264|h264|avc)\b/i.test(title)) return "H.264 / AVC";
  if (/\b(?:x265|h\.?265|h265|hevc|10[- ]?bit)\b/i.test(title)) return "HEVC / H.265";
  if (/\bav1\b/i.test(title)) return "AV1";
  if (/\bvp9\b/i.test(title)) return "VP9";
  return "Unknown";
}
function matchesSelection(item, request) {
  const title = item.title.toLowerCase();
  const candidateNames = [request.title, request.originalTitle].map(value =>
    String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
  ).filter(Boolean);
  const titleMatches = candidateNames.some(name => {
    const words = name.split(/\s+/).filter(word => word.length > 1);
    return words.length > 0 && words.every(word => title.includes(word));
  });
  const alternateAnimeMatch = request.isAnime && candidateNames.some(name =>
    name.split(/\s+/).filter(word => word.length >= 4).some(word => title.includes(word))
  );
  if (!titleMatches && !alternateAnimeMatch && !(request.isAnime && item.provider === "Nyaa")) return false;
  if (request.mediaType === "movie") {
    if (request.year && !title.includes(String(request.year)) && /\b(19|20)\d{2}\b/.test(title)) return false;
    return !/\bs\d{1,2}e\d{1,3}\b|\b\d{1,2}x\d{1,3}\b/i.test(title);
  }
  const season = Number(request.season);
  if (request.isAnime) {
    if (request.mode === "season") {
      const explicitSeason = /\bseason[ ._-]*\d+|\bs\d{1,2}\b/i.test(title);
      const selectedSeason = new RegExp("\\b(?:season[ ._-]*0?" + season + "|s0?" + season + ")\\b", "i");
      return /\b(?:batch|complete|full|collection|pack)\b/i.test(title) &&
        (!explicitSeason || selectedSeason.test(title)) &&
        (season <= 1 || explicitSeason) &&
        !/\bs\d{1,2}e\d{1,3}\b|\b\d{1,2}x\d{1,3}\b/i.test(title);
    }
    const episode = Number(request.episode);
    const exactCoordinates = new RegExp("\\bs0?" + season + "e0?" + episode + "\\b|\\b" + season + "x0?" + episode + "\\b", "i");
    if (exactCoordinates.test(title)) return true;
    const explicitSeason = new RegExp("\\b(?:season[ ._-]*0?" + season + "|s0?" + season + "|part[ ._-]*0?" + season + ")\\b", "i");
    return (season <= 1 || explicitSeason.test(title)) &&
      new RegExp("(?:^|[ ._-])0?" + episode + "(?:[ ._-]|$)", "i").test(title);
  }
  const seasonToken = new RegExp("\\b(?:season[ ._-]*0?" + season + "|s0?" + season + "(?:e\\d{1,3})?|" + season + "x\\d{1,3})(?:\\b|[ ._-])", "i");
  if (!seasonToken.test(title)) return false;
  if (request.mode === "season") {
    return /\b(?:complete|full|batch|pack|collection)\b/i.test(title) &&
      !/\bs\d{1,2}e\d{1,3}\b|\b\d{1,2}x\d{1,3}\b/i.test(title);
  }
  const episode = Number(request.episode);
  const episodeToken = new RegExp("\\bs0?" + season + "e0?" + episode + "\\b|\\b" + season + "x0?" + episode + "\\b", "i");
  return episodeToken.test(title);
}
async function fetchJson(url, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json", "User-Agent": "VividCinema/1.0 (+https://vivid-cinema.pages.dev)" },
      redirect: "follow"
    });
    if (!response.ok) throw new Error("Source returned HTTP " + response.status);
    const text = await response.text();
    if (text.length > 1_500_000) throw new Error("Source response was too large.");
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}
async function fetchText(url, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json, application/xml, text/xml, */*", "User-Agent": "VividCinema/1.0 (+https://vivid-cinema.pages.dev)" },
      redirect: "follow"
    });
    if (!response.ok) throw new Error("Source returned HTTP " + response.status);
    const text = await response.text();
    if (text.length > 1_500_000) throw new Error("Source response was too large.");
    return text;
  } finally {
    clearTimeout(timer);
  }
}
function takeRateLimit(key) {
  const now = Date.now();
  const current = requestWindows.get(key);
  if (current && now - current.startedAt < 60_000 && current.count >= 18) return false;
  requestWindows.set(key, current && now - current.startedAt < 60_000
    ? { startedAt: current.startedAt, count: current.count + 1 }
    : { startedAt: now, count: 1 });
  if (requestWindows.size > 4000) {
    for (const [id, value] of requestWindows) if (now - value.startedAt > 60_000) requestWindows.delete(id);
  }
  return true;
}
function parseTorrentio(data) {
  const streams = Array.isArray(data?.streams) ? data.streams : [];
  return streams.map(stream => {
    const title = cleanText(stream?.title || stream?.name).replace(/^Torrentio\s+/i, "");
    const hash = stream?.infoHash || stream?.infohash || "";
    return normalizeTorrent({
      infoHash: hash,
      magnet: stream?.magnet || "",
      title,
      seeds: (/(?:👤|seeders?\s*)\s*(\d+)/i.exec(String(stream?.title || "")) || [])[1],
      size: (/(?:💾|size\s*)\s*([\d.]+\s*(?:GB|MB|TB))/i.exec(String(stream?.title || "")) || [])[1],
      fileIdx: stream?.fileIdx,
      webSeeds: stream?.webSeeds || stream?.urlList
    }, "Torrentio");
  }).filter(Boolean);
}
async function searchTorrentio(request, imdb) {
  if (!imdb) return [];
  const imdbKey = "tt" + imdb;
  const path = request.mediaType === "movie"
    ? "movie/" + imdbKey
    : "series/" + imdbKey + ":" + request.season + ":" + (request.mode === "season" ? "1" : request.episode);
  const data = await fetchJson("https://torrentio.strem.fun/stream/" + path + ".json");
  return parseTorrentio(data);
}
async function searchEztv(request, imdb) {
  if (request.mediaType !== "tv" || !imdb) return [];
  const query = "?imdb_id=" + imdb + "&limit=100&page=";
  let host = "https://eztvx.to";
  let first;
  try {
    first = await fetchJson(host + "/api/get-torrents" + query + "1");
  } catch {
    host = "https://eztv.re";
    first = await fetchJson(host + "/api/get-torrents" + query + "1");
  }
  const base = host + "/api/get-torrents" + query;
  const total = Math.max(0, Number(first?.torrents_count) || 0);
  const pages = Math.min(3, Math.max(1, Math.ceil(total / 100)));
  const rest = pages > 1
    ? await Promise.all(Array.from({ length: pages - 1 }, (_, index) => fetchJson(base + (index + 2)).catch(() => null)))
    : [];
  return [first, ...rest].flatMap(data => Array.isArray(data?.torrents) ? data.torrents : [])
    .map(item => normalizeTorrent(item, "EZTV", item.filename || item.title))
    .filter(Boolean);
}
async function searchYts(request, imdb, query) {
  if (request.mediaType !== "movie") return [];
  let movies = [];
  if (imdb) {
    try {
      const data = await fetchJson("https://yts.mx/api/v2/movie_details.json?imdb_id=" + imdb + "&with_images=false&with_cast=false");
      if (data?.data?.movie) movies = [data.data.movie];
    } catch {}
  }
  if (!movies.length) {
    const term = encodeURIComponent(String(request.title || query || "").slice(0, 120));
    const data = await fetchJson("https://yts.mx/api/v2/list_movies.json?query_term=" + term + "&limit=20&sort_by=seeds");
    movies = Array.isArray(data?.data?.movies) ? data.data.movies : [];
  }
  return movies.flatMap(movie => (Array.isArray(movie?.torrents) ? movie.torrents : []).map(item => normalizeTorrent({
    hash: item.hash,
    title: [movie.title, movie.year, item.quality, item.type, item.video_codec, item.audio_channels].filter(Boolean).join(" "),
    seeds: item.seeds,
    peers: item.peers,
    size: item.size_bytes
  }, "YTS"))).filter(Boolean);
}
async function searchApibay(query) {
  const data = await fetchJson("https://apibay.org/q.php?q=" + encodeURIComponent(query));
  return (Array.isArray(data) ? data : []).map(item => normalizeTorrent({
    hash: item.info_hash || item.hash,
    title: item.name,
    seeds: item.seeders,
    peers: item.leechers,
    size: item.size
  }, "The Pirate Bay")).filter(Boolean);
}
async function searchTorrentsCsv(query) {
  const data = await fetchJson("https://torrents-csv.com/service/search?q=" + encodeURIComponent(query));
  const rows = Array.isArray(data) ? data : Array.isArray(data?.torrents) ? data.torrents : [];
  return rows.map(item => normalizeTorrent({
    hash: item.infohash || item.infoHash || item.hash,
    title: item.name || item.title,
    seeds: item.seeders,
    peers: item.leechers,
    size: item.size_bytes || item.size
  }, "TorrentsCSV")).filter(Boolean);
}
function bencodeTorrentMetadata(bytes) {
  let offset = 0;
  const parse = (depth = 0) => {
    if (depth > 64 || offset >= bytes.length) throw new Error("Invalid torrent metadata.");
    const start = offset;
    const token = bytes[offset++];
    if (token === 100) {
      const value = {};
      let info = null;
      while (offset < bytes.length && bytes[offset] !== 101) {
        const key = parse(depth + 1);
        if (typeof key.value !== "string") throw new Error("Invalid torrent dictionary key.");
        const child = parse(depth + 1);
        value[key.value] = child.value;
        if (key.value === "info") info = bytes.slice(child.start, child.end);
      }
      if (bytes[offset++] !== 101) throw new Error("Invalid torrent metadata.");
      return { value, start, end: offset, info };
    }
    if (token === 108) {
      const value = [];
      while (offset < bytes.length && bytes[offset] !== 101) value.push(parse(depth + 1).value);
      if (bytes[offset++] !== 101) throw new Error("Invalid torrent metadata.");
      return { value, start, end: offset };
    }
    if (token === 105) {
      const end = bytes.indexOf(101, offset);
      if (end < 0) throw new Error("Invalid torrent metadata.");
      const raw = new TextDecoder().decode(bytes.slice(offset, end));
      if (!/^-?\d+$/.test(raw)) throw new Error("Invalid torrent integer.");
      const value = Number(raw);
      if (!Number.isSafeInteger(value)) throw new Error("Invalid torrent integer.");
      offset = end + 1;
      return { value, start, end: offset };
    }
    if (token >= 48 && token <= 57) {
      let colon = offset;
      while (colon < bytes.length && bytes[colon] !== 58) colon += 1;
      if (colon >= bytes.length) throw new Error("Invalid torrent metadata.");
      const length = Number(new TextDecoder().decode(bytes.slice(start, colon)));
      if (!Number.isSafeInteger(length) || length < 0 || colon + 1 + length > bytes.length) throw new Error("Invalid torrent metadata.");
      offset = colon + 1 + length;
      return { value: new TextDecoder().decode(bytes.slice(colon + 1, offset)), start, end: offset };
    }
    throw new Error("Invalid torrent metadata.");
  };
  const root = parse();
  if (offset !== bytes.length || !root.info?.length) throw new Error("Torrent metadata has no valid info dictionary.");
  const webSeeds = [root.value["url-list"], root.value.httpseeds]
    .flatMap(value => Array.isArray(value) ? value : value ? [value] : [])
    .filter(value => typeof value === "string");
  return { info: root.info, webSeeds };
}
async function fetchNyaaMagnet(url, title) {
  const parsed = new URL(url, "https://nyaa.si");
  if (parsed.origin !== "https://nyaa.si") return { magnet: "", webSeeds: [] };
  let torrentUrl = parsed.href;
  const viewId = parsed.pathname.match(/^\/view\/(\d+)\/?$/)?.[1];
  if (viewId) torrentUrl = parsed.origin + "/download/" + viewId + ".torrent";
  if (!parsed.pathname.startsWith("/download/") && !viewId) return { magnet: "", webSeeds: [] };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(torrentUrl, { signal: controller.signal, headers: { "User-Agent": "VividCinema/1.0" } });
    if (!response.ok) return { magnet: "", webSeeds: [] };
    if (response.url && new URL(response.url).origin !== "https://nyaa.si") return { magnet: "", webSeeds: [] };
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength < 64 || buffer.byteLength > 2_500_000) return { magnet: "", webSeeds: [] };
    const metadata = bencodeTorrentMetadata(new Uint8Array(buffer));
    const digest = await crypto.subtle.digest("SHA-1", metadata.info);
    const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
    return { magnet: magnetFor(hash, title), webSeeds: metadata.webSeeds };
  } catch {
    return { magnet: "", webSeeds: [] };
  } finally {
    clearTimeout(timer);
  }
}
async function searchNyaa(request, query) {
  if (!request.isAnime) return [];
  const baseTitle = request.originalTitle || request.title || query;
  const season = Number(request.season);
  const episode = Number(request.episode);
  const seasonTag = Number.isFinite(season) ? "S" + String(season).padStart(2, "0") : "";
  const episodeTag = Number.isFinite(episode) ? "E" + String(episode).padStart(2, "0") : "";
  const terms = request.mode === "episode"
    ? [baseTitle + " " + seasonTag + episodeTag, baseTitle + " " + episode]
    : request.mode === "season"
      ? [baseTitle + " Season " + season + " batch", baseTitle + " " + seasonTag + " batch", baseTitle + " batch"]
      : [baseTitle];
  const feeds = await Promise.allSettled(terms.map(term =>
    fetchText("https://nyaa.si/?page=rss&q=" + encodeURIComponent(term) + "&c=1_0&f=0")
  ));
  const successfulFeeds = feeds.filter(result => result.status === "fulfilled").map(result => result.value);
  if (!successfulFeeds.length) throw new Error("Nyaa anime search is temporarily unavailable.");
  const seenLinks = new Set();
  const items = successfulFeeds.flatMap(rss => rss.match(/<item>[\s\S]*?<\/item>/gi) || [])
    .filter(item => {
      const link = (/<link>([\s\S]*?)<\/link>/i.exec(item) || [])[1]?.trim();
      if (!link || seenLinks.has(link)) return false;
      seenLinks.add(link);
      return true;
    }).slice(0, 16);
  const torrents = await Promise.all(items.map(async item => {
    const title = cleanText((/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/i.exec(item) || /<title>([\s\S]*?)<\/title>/i.exec(item) || [])[1]);
    const link = (/<link>([\s\S]*?)<\/link>/i.exec(item) || [])[1]?.trim();
    const seeds = Number((/<nyaa:seeders>(\d+)<\/nyaa:seeders>/i.exec(item) || [])[1] || 0);
    const peers = Number((/<nyaa:leechers>(\d+)<\/nyaa:leechers>/i.exec(item) || [])[1] || 0);
    const infoHash = cleanText((/<nyaa:infoHash>([^<]+)<\/nyaa:infoHash>/i.exec(item) || [])[1], 64);
    const metadata = validHash(infoHash)
      ? { magnet: magnetFor(infoHash, title), webSeeds: [] }
      : (link ? await fetchNyaaMagnet(link, title) : { magnet: "", webSeeds: [] });
    return normalizeTorrent({ title, magnet: metadata.magnet, webSeeds: metadata.webSeeds, seeds, peers }, "Nyaa");
  }));
  return torrents.filter(Boolean);
}
export async function onRequest({ request, env = {} }) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...JSON_HEADERS, "Access-Control-Allow-Origin": request.headers.get("Origin") || "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" } });
  if (request.method !== "POST") return json(405, { error: "Method not allowed." }, { Allow: "POST, OPTIONS" });
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json(403, { error: "Cross-origin download search is not allowed." });
  const clientKey = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!takeRateLimit(clientKey)) return json(429, { error: "Too many searches. Wait a moment and try again." });
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > 6000) return json(413, { error: "Search request is too large." });
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 6000) return json(413, { error: "Search request is too large." });
    body = JSON.parse(raw);
  } catch { return json(400, { error: "A valid JSON search request is required." }); }
  const mediaType = body?.mediaType === "tv" ? "tv" : body?.mediaType === "movie" ? "movie" : "";
  const mode = ["title", "episode", "season"].includes(body?.mode) ? body.mode : "title";
  const title = cleanText(body?.title, 140);
  const originalTitle = cleanText(body?.originalTitle, 140);
  const imdb = imdbNumber(body?.imdbId);
  const season = Number(body?.season);
  const episode = Number(body?.episode);
  if (!mediaType || !title || (mediaType === "tv" && (!Number.isInteger(season) || season < 0 || season > 99 ||
      (mode === "episode" && (!Number.isInteger(episode) || episode < 0 || episode > 999))))) {
    return json(400, { error: "The selected title, season or episode is invalid." });
  }
  if (mediaType === "movie" && mode !== "title") return json(400, { error: "Movies use title search." });
  if (mediaType === "tv" && mode === "title") return json(400, { error: "TV downloads require an episode or season selection." });
  const query = mediaType === "movie"
    ? [title, /^\d{4}$/.test(String(body?.year || "")) ? body.year : ""].filter(Boolean).join(" ")
    : mode === "season"
      ? title + " Season " + season + " Complete"
      : title + " S" + String(season).padStart(2, "0") + "E" + String(episode).padStart(2, "0");
  const tasks = [];
  if (imdb) tasks.push(["Torrentio", () => searchTorrentio({ mediaType, mode, season, episode, isAnime: body?.isAnime === true }, imdb)]);
  if (mediaType === "tv" && imdb) tasks.push(["EZTV", () => searchEztv({ mediaType, mode, season, episode }, imdb)]);
  if (mediaType === "movie") tasks.push(["YTS", () => searchYts({ mediaType, title }, imdb, query)]);
  tasks.push(["The Pirate Bay", () => searchApibay(query)]);
  tasks.push(["TorrentsCSV", () => searchTorrentsCsv(query)]);
  if (body?.isAnime === true) tasks.push(["Nyaa", () => searchNyaa({ isAnime: true }, [originalTitle || title, mode === "episode" ? episode : mode === "season" ? "batch" : ""].filter(Boolean).join(" "))]);

  // Search authorised direct-file catalogues alongside the existing torrent indexers.
  const directRequest = { title, originalTitle, year: body?.year, mediaType, mode, season, episode, isAnime: body?.isAnime === true };
  tasks.push(["Wikimedia Commons", () => searchWikimediaCommons(directRequest)]);
  if (body?.isAnime !== true) {
    tasks.push(["Library of Congress", () => searchLibraryOfCongress(directRequest)]);
    tasks.push(["NASA Media Library", () => searchNasaMedia(directRequest)]);
    // DVIDS requires a registered key; keep it disabled until the Pages secret is set.
    if (String(env.DVIDS_API_KEY || "").trim()) {
      tasks.push(["DVIDS", () => searchDvidsMedia(directRequest, env)]);
    }
  }

  const settled = await mapLimit(tasks, 2, ([, run]) => run());
  const results = [];
  const providers = [];
  for (let i = 0; i < settled.length; i += 1) {
    const result = settled[i];
    providers.push({ name: tasks[i][0], ok: result.status === "fulfilled" });
    if (result.status === "fulfilled" && Array.isArray(result.value)) results.push(...result.value);
  }
  const unique = new Map();
  for (const item of results) {
    if (!matchesSelection(item, { mediaType, mode, title, originalTitle, year: body?.year, season, episode, isAnime: body?.isAnime === true })) continue;
    const key = item.sourceType === "direct"
      ? "url:" + item.downloadUrl
      : item.infoHash || item.magnet?.match(/btih:([^&]+)/i)?.[1] || item.id;
    if (key && !unique.has(key)) unique.set(key, item);
  }
  const releases = [...unique.values()]
    .sort((a, b) => Number(b.sourceType === "direct") - Number(a.sourceType === "direct") ||
      b.seeds - a.seeds || qualityRank(b.quality) - qualityRank(a.quality))
    .slice(0, MAX_RESULTS);
  return json(200, {
    releases,
    providers,
    message: releases.length ? null : "No matching authorised direct files or torrent releases were returned. Try another title spelling or episode."
  });
}
function qualityRank(value) {
  return ({ "4K": 4, "1080p": 3, "720p": 2, "480p": 1 })[value] || 0;
}
