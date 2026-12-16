function normalizeRecallTitle(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Compare a proposed title with a catalogue result using complete normalized
 * title equality. Similar prefixes are deliberately not accepted: "The Thing"
 * must not silently verify as "The Thing from Another World".
 *
 * TMDB alternate-title records can be supplied as strings or title/name
 * objects. The caller remains responsible for fetching those records.
 */
export function matchesRecallTitle(candidateTitle, result, aliases = []) {
  const wanted = normalizeRecallTitle(candidateTitle);
  if (!wanted) return false;
  const catalogueTitles = [
    result?.title,
    result?.name,
    ...(Array.isArray(aliases) ? aliases.map(alias =>
      typeof alias === "string" ? alias : alias?.title || alias?.name
    ) : [])
  ];
  return catalogueTitles.some(value => normalizeRecallTitle(value) === wanted);
}

export { normalizeRecallTitle };
