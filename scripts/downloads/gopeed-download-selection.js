const VIDEO_FILE = /\.(?:mp4|m4v|mkv|webm|mov|ogv|avi|ts|m2ts|mpg|mpeg|flv|3gp)$/i;
const EXTRA_FILE = /(?:^|[ ._\-/])(?:sample|trailer|teaser|featurette|behind[ ._-]?the[ ._-]?scenes|extras?|bonus|deleted[ ._-]?scenes?)(?:[ ._\-/]|$)/i;

export function selectSingleVideoFile(files, { mediaKind, season, episode } = {}) {
  if (!Array.isArray(files) || !["movie", "episode"].includes(mediaKind)) return null;
  const candidates = files.filter(file =>
    Number.isSafeInteger(file?.index) && file.index >= 0 &&
    typeof file?.name === "string" && VIDEO_FILE.test(file.name) &&
    Number.isSafeInteger(Number(file.size)) && Number(file.size) > 0 &&
    !EXTRA_FILE.test(String(file.path || file.name))
  );
  if (!candidates.length) return null;

  if (mediaKind === "episode") {
    const s = Number(season), e = Number(episode);
    if (!Number.isInteger(s) || s < 0 || !Number.isInteger(e) || e < 0) return null;
    const coordinates = new RegExp("(?:^|[^a-z0-9])(?:s0?" + s + "[ ._-]*e0?" + e + "|" + s + "x0?" + e + ")(?:[^0-9]|$)", "i");
    const exact = candidates.filter(file => coordinates.test(String(file.path || file.name)));
    if (exact.length === 1) return exact[0];
    if (exact.length > 1) return exact.sort((a, b) => Number(b.size) - Number(a.size))[0];
    if (candidates.length === 1) return candidates[0];
    return null;
  }

  // Movie torrents can contain samples and bonus clips. Select the largest
  // remaining video file, which is normally the feature film itself.
  return candidates.sort((a, b) => Number(b.size) - Number(a.size))[0];
}
