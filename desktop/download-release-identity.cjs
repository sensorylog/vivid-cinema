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
const ALLOWED_PREFIXES = new Set([
  "yts", "mx", "rarbg", "1337x", "eztv", "ettv", "torrent", "download",
  "www", "galaxy", "evo", "ntb", "ctrlhd"
]);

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
  const titleWords = WORDS(media.title);
  const releaseWords = WORDS(releaseTitle);
  if (!titleWords.length) return false;
  const titleStart = sequenceIndex(releaseWords, titleWords);
  if (titleStart < 0) return false;
  const end = titleStart + titleWords.length;

  if (media.media_type === "tv") {
    const season = Number(media.season);
    const episode = Number(media.episode);
    if (!Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 0) return false;
    if (releaseWords.slice(0, titleStart).some(word => !ALLOWED_PREFIXES.has(word))) return false;
    const text = releaseTitle.toLowerCase();
    const seasonText = String(season).padStart(2, "0");
    const episodeText = String(episode).padStart(2, "0");
    const coordinates = [
      new RegExp("\\bs" + seasonText + "e" + episodeText + "(?:\\b|[-e])", "i"),
      new RegExp("\\b" + season + "x" + episodeText + "\\b", "i")
    ];
    return coordinates.some(pattern => pattern.test(text));
  }

  if (media.media_type !== "movie") return false;
  const year = String(media.year ?? "").match(/^(19|20)\d{2}$/)?.[0];
  if (!year) return false;
  const releaseYears = releaseWords
    .map((word, index) => ({ word, index }))
    .filter(item => item.index < titleStart || item.index >= end)
    .filter(item => /^(19|20)\d{2}$/.test(item.word))
    .map(item => item.word);
  if (!releaseYears.includes(year) || releaseYears.some(candidate => candidate !== year)) return false;
  const yearAfterTitle = releaseWords.findIndex((word, index) => index >= end && word === year);
  if (yearAfterTitle >= 0 && yearAfterTitle !== end) return false;
  if (releaseWords.slice(0, titleStart).some(word => !ALLOWED_PREFIXES.has(word))) return false;
  return true;
}

function classifyReleaseQuality(title) {
  const text = String(title || "").toLowerCase();
  if (/\b(?:4320p|8k)\b/.test(text)) return "4320p";
  if (/\b(?:2160p|4k|uhd)\b/.test(text)) return "2160p";
  if (/\b1080p\b/.test(text)) return "1080p";
  if (/\b720p\b/.test(text)) return "720p";
  if (/\b480p\b/.test(text)) return "480p";
  if (/\b(?:360p|240p)\b/.test(text)) return "low";
  return "unknown";
}

module.exports = { matchesSelectedRelease, classifyReleaseQuality };
