// Contextual classification for the separately gated adult inventory.
// Ratings alone (R, TV-MA, NC-17) are never treated as a qualifying signal.
const ADULT_SEARCH_PATTERNS = Object.freeze([
  /\badult\s+(?:film|films|movie|movies|content|cinema)\b/i,
  /\berotic(?:\s+(?:film|films|movie|movies|series|show|shows))?\b/i,
  /\bxxx\b/i
]);

export function isExplicitSexualSearchIntent(query = "") {
  const value = String(query || "").normalize("NFKC").trim();
  return Boolean(value && ADULT_SEARCH_PATTERNS.some(pattern => pattern.test(value)));
}

export function isExplicitlyAdultTitle(item = {}) {
  return item?.adult === true || item?.raw?.adult === true;
}
