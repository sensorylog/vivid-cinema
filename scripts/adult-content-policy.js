// Contextual classification for the separately controlled adult inventory.
// Ratings alone (R, TV-MA, NC-17) are never treated as a qualifying signal.
const ADULT_SEARCH_PATTERNS = Object.freeze([
  /\b(?:adult|erotic|porn(?:ographic)?)\s+(?:film|films|movie|movies|title|titles|content|cinema|series|show|shows|anime)\b/i,
  /\berotic(?:\s+(?:film|films|movie|movies|series|show|shows|titles?))?\b/i,
  /\bxxx\b/i,
  /\bhentai\b/i,
  /\b(?:sexual|sexually explicit|sex)\s+(?:content|films|movies|titles|anime)\b/i,
  /\bnude\s+(?:films|movies|titles|anime)\b/i
]);

export function isExplicitSexualSearchIntent(query = "") {
  const value = String(query || "").normalize("NFKC").trim();
  return Boolean(value && ADULT_SEARCH_PATTERNS.some(pattern => pattern.test(value)));
}

export function isExplicitlyAdultTitle(item = {}) {
  return item?.adult === true || item?.raw?.adult === true;
}
