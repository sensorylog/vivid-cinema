export function parseOfflineContentIdentity(contentId) {
  const match = String(contentId || "").match(/^(movie|tv):(\d{1,12})(?::s(\d{1,3})(?::e(\d{1,3}))?)?$/);
  if (!match || (match[1] === "movie" && match[3] != null)) return null;
  const season = match[3] == null ? null : Number(match[3]);
  const episode = match[4] == null ? null : Number(match[4]);
  if (season != null && season > 999) return null;
  if (episode != null && (season == null || episode < 1 || episode > 999)) return null;
  return { mediaType: match[1], tmdbId: match[2], season, episode };
}
