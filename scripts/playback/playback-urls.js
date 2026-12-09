import { VIVID_CONFIG } from "../config.js";

const cleanBase = (value, fallback) => String(value || fallback).replace(/\/+$/, "");
const isResumePoint = value => Number.isFinite(Number(value)) && Number(value) > 5;
const isMediaType = params => params?.type === "movie" || params?.type === "tv";
const positiveRouteNumber = (value, max) => Math.min(max, Math.max(1, Math.trunc(Number(value) || 1)));
const autoplayAllowed = () => typeof window === "undefined" || window.vividKidsMode !== true || window.vividKidsProfile?.autoplayEnabled === true;
const addResume = (query, key, startAt) => {
  if (isResumePoint(startAt)) query.set(key, String(Math.floor(Number(startAt))));
};

function standardId(params, tmdbId, imdbId) {
  if (!isMediaType(params)) return "";
  const routeId = String(params?.id || "").trim();
  const candidate = String(tmdbId || imdbId || routeId).trim();
  return /^tt\d{1,12}$/i.test(candidate) || /^\d{1,12}$/.test(candidate) ? candidate : "";
}

function tmdbOnlyId(params, tmdbId) {
  const id = String(tmdbId || (/^\d+$/.test(String(params?.id || "")) ? params.id : "")).trim();
  return /^\d{1,12}$/.test(id) ? id : "";
}

export function buildVidapiEmbedUrl(params, { startAt = 0 } = {}) {
  if (!isMediaType(params)) return "";
  const id = standardId(params, "", "");
  if (!id) return "";
  const base = cleanBase(VIVID_CONFIG.api.vidapiEmbedBaseUrl, "https://vaplayer.ru");
  const query = new URLSearchParams({ autoplay: autoplayAllowed() ? "1" : "0", controls: "1", overlay: "1" });
  addResume(query, "resumeAt", startAt);
  const path = params.type === "tv"
    ? "/embed/tv/" + encodeURIComponent(id) + "/" + positiveRouteNumber(params.season, 100) + "/" + positiveRouteNumber(params.episode, 10000)
    : "/embed/movie/" + encodeURIComponent(id);
  return base + path + "?" + query;
}

export function buildVidsrcEmbedUrl(params, { tmdbId = "", imdbId = "", startAt = 0 } = {}) {
  if (!isMediaType(params)) return "";
  const routeId = String(params?.id || "").trim();
  const id = String(tmdbId || imdbId || (/^tt\d{1,12}$/i.test(routeId) ? routeId : /^\d{1,12}$/.test(routeId) ? routeId : "")).trim();
  if (!/^tt\d{1,12}$/i.test(id) && !/^\d{1,12}$/.test(id)) return "";
  const base = cleanBase(VIVID_CONFIG.api.vidsrcEmbedBaseUrl, "https://vidsrc.sh");
  const path = params.type === "tv"
    ? "/embed/tv/" + encodeURIComponent(id) + "/" + positiveRouteNumber(params.season, 100) + "/" + positiveRouteNumber(params.episode, 10000)
    : "/embed/movie/" + encodeURIComponent(id);
  const query = new URLSearchParams({ ds_lang: "en" });
  addResume(query, "startAt", startAt);
  return base + path + "?" + query;
}

export function buildVidlinkEmbedUrl(params, { tmdbId = "", malId = "", anime = false, startAt = 0, track = "sub" } = {}) {
  if (!isMediaType(params)) return "";
  const base = cleanBase(VIVID_CONFIG.api.vidlinkEmbedBaseUrl, "https://vidlink.pro");
  // Vivid's server-picker tap is the user's play intent; ask the provider to begin playback.
  const query = new URLSearchParams({ primaryColor: "e50914", secondaryColor: "1b1b1b", iconColor: "ffffff", title: "false", poster: "false", autoplay: autoplayAllowed() ? "true" : "false" });
  addResume(query, "startAt", startAt);
  if (anime) {
    if (!/^\d+$/.test(String(malId || ""))) return "";
    query.set("fallback", "true");
    const audio = track === "dub" ? "dub" : "sub";
    return base + "/anime/" + encodeURIComponent(String(malId)) + "/" + positiveRouteNumber(params.episode, 10000) + "/" + audio + "?" + query;
  }
  const id = tmdbOnlyId(params, tmdbId);
  if (!id) return "";
  const path = params.type === "tv"
    ? "/tv/" + encodeURIComponent(id) + "/" + positiveRouteNumber(params.season, 100) + "/" + positiveRouteNumber(params.episode, 10000)
    : "/movie/" + encodeURIComponent(id);
  return base + path + "?" + query;
}

export function buildVidplusEmbedUrl(params, { tmdbId = "", aniListId = "", anime = false, startAt = 0, track = "sub" } = {}) {
  if (!isMediaType(params)) return "";
  const base = cleanBase(VIVID_CONFIG.api.vidplusEmbedBaseUrl, "https://player.vidplus.to");
  const query = new URLSearchParams({ autoplay: autoplayAllowed() ? "true" : "false", primarycolor: "e50914", secondarycolor: "171717", iconcolor: "ffffff" });
  if (anime) {
    if (!/^\d+$/.test(String(aniListId || ""))) return "";
    query.set("dub", String(track === "dub"));
    return base + "/embed/anime/" + encodeURIComponent(String(aniListId)) + "/" + positiveRouteNumber(params.episode, 10000) + "?" + query;
  }
  const id = tmdbOnlyId(params, tmdbId);
  if (!id) return "";
  addResume(query, "progress", startAt);
  const path = params.type === "tv"
    ? "/embed/tv/" + encodeURIComponent(id) + "/" + positiveRouteNumber(params.season, 100) + "/" + positiveRouteNumber(params.episode, 10000)
    : "/embed/movie/" + encodeURIComponent(id);
  return base + path + "?" + query;
}

export function buildVidkingEmbedUrl(params, { tmdbId = "", startAt = 0 } = {}) {
  if (!isMediaType(params)) return "";
  const id = tmdbOnlyId(params, tmdbId);
  if (!id) return "";
  const query = new URLSearchParams({ color: "e50914", autoPlay: autoplayAllowed() ? "true" : "false" });
  // VidKing documents progress as a timestamp in seconds.
  addResume(query, "progress", startAt);
  const path = params.type === "tv"
    ? "/embed/tv/" + encodeURIComponent(id) + "/" + positiveRouteNumber(params.season, 100) + "/" + positiveRouteNumber(params.episode, 10000)
    : "/embed/movie/" + encodeURIComponent(id);
  return "https://www.vidking.net" + path + "?" + query;
}


function movieTvId(params, tmdbId = "", imdbId = "") {
  return standardId(params, tmdbId, imdbId);
}
function movieTvPath(params, id, prefix = "/embed") {
  if (!id) return "";
  return params.type === "tv"
    ? prefix + "/tv/" + encodeURIComponent(id) + "/" + positiveRouteNumber(params.season, 100) + "/" + positiveRouteNumber(params.episode, 10000)
    : prefix + "/movie/" + encodeURIComponent(id);
}
export function buildEmbedWaveUrl(params, { tmdbId = "" } = {}) {
  if (!isMediaType(params)) return "";
  const id = tmdbOnlyId(params, tmdbId);
  return id ? "https://embedwave.cc" + movieTvPath(params, id) + "?autoplay=" + (autoplayAllowed() ? "true" : "false") : "";
}
export function buildVidFastUrl(params, { tmdbId = "", imdbId = "" } = {}) {
  if (!isMediaType(params)) return "";
  const id = movieTvId(params, tmdbId, imdbId);
  return id ? "https://vidfast.to" + movieTvPath(params, id) : "";
}
export function buildEzVidApiUrl(params, { tmdbId = "" } = {}) {
  if (!isMediaType(params)) return "";
  const id = tmdbOnlyId(params, tmdbId);
  return id ? "https://ezvidapi.com" + movieTvPath(params, id) : "";
}
export function buildEmbedApiStreamUrl(params, { tmdbId = "", imdbId = "" } = {}) {
  if (!isMediaType(params)) return "";
  const id = movieTvId(params, tmdbId, imdbId);
  return id ? "https://watch.embed-api.stream" + movieTvPath(params, id) : "";
}
export function buildMoviesApiUrl(params, { tmdbId = "", imdbId = "", startAt = 0 } = {}) {
  if (!isMediaType(params)) return "";
  const id = movieTvId(params, tmdbId, imdbId);
  if (!id) return "";
  const path = params.type === "tv"
    ? "/tv/" + encodeURIComponent(id) + "/" + positiveRouteNumber(params.season, 100) + "/" + positiveRouteNumber(params.episode, 10000)
    : "/movie/" + encodeURIComponent(id);
  const query = new URLSearchParams({ theme: "e50914" });
  addResume(query, "t", startAt);
  return "https://moviesapi.to" + path + "?" + query;
}

/**
 * BingeAPI is the primary movie/TV embed. It accepts either a TMDB numeric ID
 * or an IMDb tt... ID and owns its internal server selection/failover.
 */
export function buildBingeApiUrl(params, { tmdbId = "", imdbId = "" } = {}) {
  if (!isMediaType(params)) return "";
  const id = standardId(params, tmdbId, imdbId);
  if (!id) return "";
  const query = new URLSearchParams({
    theme: "dark",
    color: "e50914",
    title: "0",
    episodes: "0",
    next: "0",
    autonext: "0",
    autoplay: autoplayAllowed() ? "1" : "0",
    right_click: "0"
  });
  let path;
  if (params.type === "tv") {
    const season = params.season == null || params.season === "" ? 1 : Number(params.season);
    const episode = params.episode == null || params.episode === "" ? 1 : Number(params.episode);
    if (!Number.isInteger(season) || season < 1 || season > 100 || !Number.isInteger(episode) || episode < 1 || episode > 10000) return "";
    path = "/embed/tv/" + encodeURIComponent(id) + "/" + season + "/" + episode;
  } else {
    path = "/embed/movie/" + encodeURIComponent(id);
  }
  return "https://bingeapi.st" + path + "?" + query;
}
