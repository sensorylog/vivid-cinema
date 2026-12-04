export function parseOfflineContentIdentity(contentId) {
  const match = String(contentId || "").match(/^(movie|tv):(\d{1,12})(?::s(\d{1,3})(?::e(\d{1,3}))?)?$/);
  if (!match || (match[1] === "movie" && match[3] != null)) return null;
  const season = match[3] == null ? null : Number(match[3]);
  const episode = match[4] == null ? null : Number(match[4]);
  if (season != null && season > 999) return null;
  if (episode != null && (season == null || episode < 1 || episode > 999)) return null;
  return { mediaType: match[1], tmdbId: match[2], season, episode };
}

export function isValidOfflineMagnetUri(value) {
  if (typeof value !== "string" || value.length > 8192 || !/^magnet:\?/i.test(value)) return false;
  const query = new URLSearchParams(value.slice(value.indexOf("?") + 1));
  const hasSupportedHash = query.getAll("xt").some(hash =>
    /^urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})$/i.test(hash) ||
    /^urn:btmh:1220[a-f0-9]{64}$/i.test(hash)
  );
  if (!hasSupportedHash) return false;
  return query.getAll("tr").every(tracker => {
    try {
      const url = new URL(tracker);
      return ["udp:", "http:", "https:"].includes(url.protocol) &&
        Boolean(url.hostname) && !url.username && !url.password;
    } catch { return false; }
  });
}
