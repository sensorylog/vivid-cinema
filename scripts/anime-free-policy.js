// All Anime catalogue titles now use the single free Anime experience.
// Keep this compatibility helper while older route callers are retired.
export function isFreeAnimePreviewRoute({ id, type } = {}) {
  return type === "tv" && String(id || "").length > 0;
}
