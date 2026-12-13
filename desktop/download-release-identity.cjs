"use strict";

const WORDS = value => String(value ?? "")
  .normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, " ")
  .trim()
  .split(/\s+/)
  .filter(Boolean);

const LEADING_GROUPS = /^(?:\s*\[[^\]]{1,48}\]\s*)+/;
const BLOCKED_RELEASE = /\b(?:fan[\s._-]*edit|fanmade|parody|trailer|teaser|sample|clip|workprint|proof|camrip)\b/i;
function sequenceIndex(haystack, needle) {
  if (!needle.length || needle.length > haystack.length) return -1;
  for (let index = 0; index <= haystack.length - needle.length; index += 1) {
    if (needle.every((word, offset) => haystack[index + offset] === word)) return index;
  }
  return -1;
}

function matchesSelectedRelease(media, result) {
  if (!media || !result || typeof result.title !== "string" || BLOCKED_RELEASE.test(result.title)) return false;
  const releaseTitle = result.title.replace(LEADING_GROUPS, "");
  const releaseWords = WORDS(releaseTitle);
  const titleCandidates = [media.title, media.originalTitle, media.original_title, media.name]
    .flatMap(value => {
      const words = WORDS(value);
      if (!words.length) return [];
      return ["the", "a", "an"].includes(words[0]) && words.length > 1
        ? [words, words.slice(1)]
        : [words];
    });
  const matchedTitle = titleCandidates
    .map(words => ({ words, start: sequenceIndex(releaseWords, words) }))
    .find(match => match.start >= 0);
  if (!matchedTitle) return false;
  const naturalPrefixWords = new Set(["a", "an", "the", "another", "this", "that", "my", "our", "his", "her", "their", "of", "for", "from", "with", "and", "or"]);
  if (releaseWords.slice(0, matchedTitle.start).some(word => naturalPrefixWords.has(word))) return false;

  if (media.media_type === "tv") {
    const season = Number(media.season);
    const episode = Number(media.episode);
    if (!Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 0) return false;
    const s = String(season), e = String(episode);
    const coordinates = [
      new RegExp("\\bs0?" + s + "[ ._-]*e0?" + e + "\\b", "i"),
      new RegExp("\\b" + s + "x0?" + e + "\\b", "i"),
      new RegExp("\\bseason[ ._-]*0?" + s + "[ ._-]+(?:episode|ep)[ ._-]*0?" + e + "\\b", "i")
    ];
    return coordinates.some(pattern => pattern.test(releaseTitle));
  }

  if (media.media_type !== "movie") return false;
  const year = String(media.year ?? "").match(/^(19|20)\d{2}$/)?.[0];
  if (!year) return true;
  const start = matchedTitle.start;
  const end = start + matchedTitle.words.length;
  const releaseYears = releaseWords
    .map((word, index) => ({ word, index }))
    .filter(item => item.index < start || item.index >= end)
    .map(item => item.word)
    .filter(word => /^(19|20)\d{2}$/.test(word));
  return releaseYears.length === 0 || releaseYears.includes(year);
}

function classifyReleaseQuality(title) {
  const text = String(title || "").toLowerCase();
  if (/\b(?:4320p|8k)\b/.test(text)) return "4320p";
  if (/\b(?:2160p|4k|uhd)\b/.test(text)) return "2160p";
  if (/\b1440p\b/.test(text)) return "1440p";
  if (/\b1080p\b/.test(text)) return "1080p";
  if (/\b720p\b/.test(text)) return "720p";
  if (/\b480p\b/.test(text)) return "480p";
  if (/\b(?:360p|240p)\b/.test(text)) return "low";
  return "unknown";
}

module.exports = { matchesSelectedRelease, classifyReleaseQuality };
