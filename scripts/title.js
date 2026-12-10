// Vivid Cinema title renderer baseline restored from the last known-good implementation.
import { tmdbApi } from "./tmdb.js";
import { getImageUrl, getMediaUrl, isReleasedMedia, normalizeMedia, normalizeResults } from "./media.js";
import { getRoute, buildWatchUrl } from "./routes.js";
import { escapeHtml, getErrorMessage } from "./utils.js";
import { hasLibraryItem, startLibrarySync, toggleLibraryItem, upsertLibraryItem } from "./library.js";
import { getProviderCountry, setProviderCountry } from "./provider-region.js";
import { getLatestPlaybackProgress } from "./recommendations.js";
import { recordBehavior } from "./intelligence.js";
import { setPageSeo } from "./seo.js";
import { isTitleAllowed, filterAllowedTitles, renderParentalBlock } from "./parental-controls.js";
import { buildTitleDownloadQuery, getBrowserDownloadProvider, isDirectDownload, matchesTitleDownloadSelection, parseReleaseQuality, searchTitleDownloadReleases } from "./downloads/title-download-discovery.js";
import { selectSingleVideoFile } from "./downloads/gopeed-download-selection.js";
import "./downloads/browser-webtorrent-provider.js";

const $ = (id) => document.getElementById(id);
const route = getRoute();
let media = null;
let currentDetails = null;
let trailerKeydownBound = false;
let trailerReturnFocus = null;
let seasonLoadSequence = 0;
let titleDownloadUnsubscribers = [];
let titleDownloadAbortController = null;
let titleDownloadReturnFocus = null;
const activeTitleDownloadIds = new Set();
const activeTitleDownloadControls = new Map();
const PROVIDER_COUNTRIES = [
  ["US", "United States"],
  ["GH", "Ghana"],
  ["GB", "United Kingdom"],
  ["CA", "Canada"],
  ["NG", "Nigeria"],
  ["ZA", "South Africa"],
  ["AU", "Australia"]
];

function formatRuntime(minutes) {
  if (!minutes) return "";
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return hours ? hours + "h " + mins + "m" : mins + "m";
}

function trailerVideos(details) {
  const videos = (details.videos?.results || [])
    .filter((video) => video.site === "YouTube" && ["Trailer", "Teaser", "Clip", "Featurette"].includes(video.type));
  const official = videos.filter((video) => video.official !== false);
  // Prefer official uploads, but never hide a valid TMDB trailer just because
  // the YouTube record is not marked official.
  return (official.length ? official : videos).slice(0, 8);
}

function getInitialCountry(details) {
  const stored = getProviderCountry();
  if (stored && details["watch/providers"]?.results?.[stored]) return stored;
  return details["watch/providers"]?.results?.US ? "US" : Object.keys(details["watch/providers"]?.results || {})[0] || stored || "US";
}

function libraryItem() {
  return { id: media.id, media_type: media.media_type, title: media.title, year: media.year, poster_path: media.poster_path, backdrop_path: media.backdrop_path };
}

function renderLibraryActions() {
  const item = libraryItem();
  const favorite = hasLibraryItem("favorites", item);
  const watchLater = hasLibraryItem("watchLater", item);
  return '<div class="vivid-title-library-actions" aria-label="Library actions">' +
    '<button class="vivid-button vivid-button--secondary" type="button" id="library-favorite"><i class="bi bi-heart' + (favorite ? '-fill' : '') + '"></i> ' + (favorite ? "Favorited" : "Favorite") + '</button>' +
    '<button class="vivid-button vivid-button--secondary" type="button" id="library-watch-later"><i class="bi bi-clock' + (watchLater ? '-fill' : '') + '"></i> ' + (watchLater ? "Saved" : "Watch later") + '</button>' +
    '<a class="vivid-button vivid-button--ghost" href="library.html"><i class="bi bi-bookmark"></i> My Library</a></div>';
}

function wireLibraryActions() {
  const item = libraryItem();
  const favorite = $("library-favorite");
  const watchLater = $("library-watch-later");
  favorite?.addEventListener("click", () => {
    toggleLibraryItem("favorites", item);
    favorite.innerHTML = hasLibraryItem("favorites", item) ? '<i class="bi bi-heart-fill"></i> Favorited' : '<i class="bi bi-heart"></i> Favorite';
  });
  watchLater?.addEventListener("click", () => {
    toggleLibraryItem("watchLater", item);
    watchLater.innerHTML = hasLibraryItem("watchLater", item) ? '<i class="bi bi-clock-fill"></i> Saved' : '<i class="bi bi-clock"></i> Watch later';
  });
}

function renderError(message) {
  setPageSeo({ title: "Title unavailable · Vivid Cinema", description: "This movie or series could not be found on Vivid Cinema.", robots: "noindex,follow" });
  $("title-content").innerHTML = '<section class="vivid-title-error"><i class="bi bi-exclamation-circle"></i><h1>We couldn’t load this title.</h1><p>' + escapeHtml(message) + '</p><a class="vivid-button vivid-button--secondary" href="home.html">Back to browse</a></section>';
}

function renderTrailerSection(details) {
  const videos = trailerVideos(details);
  if (!videos.length) return "";
  return '<section class="vivid-title-section"><div class="vivid-section-heading"><div><span>VIDEO</span><h2>Trailers & clips</h2></div></div><div class="vivid-video-grid">' +
    videos.map((video, index) => '<button class="vivid-video-card" type="button" data-video-key="' + escapeHtml(video.key) + '" data-video-title="' + escapeHtml(video.name || "Trailer") + '"><div class="vivid-video-thumb"><img loading="lazy" src="https://i.ytimg.com/vi/' + encodeURIComponent(video.key) + '/hqdefault.jpg" alt=""><span><i class="bi bi-play-fill"></i></span></div><strong>' + escapeHtml(video.name || (index === 0 ? "Trailer" : "Video")) + '</strong><small>' + escapeHtml(video.type || "Video") + '</small></button>').join("") +
    '</div></section>';
}

function renderProviderGroups(details, countryCode) {
  const country = details["watch/providers"]?.results?.[countryCode];
  const availableCountries = details["watch/providers"]?.results || {};
  if (!country) {
    return '<section class="vivid-title-section"><div class="vivid-section-heading"><div><span>WHERE TO WATCH</span><h2>Provider availability</h2></div><label class="vivid-country-picker"><span>Country</span><select id="provider-country">' +
      PROVIDER_COUNTRIES.filter(([code]) => availableCountries[code]).map(([code, name]) => '<option value="' + code + '">' + name + '</option>').join("") +
      '</select></label></div><p class="vivid-muted">No provider listings are available for this country. Try another country.</p></section>';
  }

  const groups = [
    ["Stream", country.flatrate],
    ["Free", country.free],
    ["Rent", country.rent],
    ["Buy", country.buy]
  ].filter(([, items]) => Array.isArray(items) && items.length);

  const countryOptions = PROVIDER_COUNTRIES
    .filter(([code]) => availableCountries[code])
    .map(([code, name]) => '<option value="' + code + '"' + (code === countryCode ? " selected" : "") + ">" + name + "</option>")
    .join("");

  if (!groups.length) {
    return '<section class="vivid-title-section"><div class="vivid-section-heading"><div><span>WHERE TO WATCH</span><h2>Provider availability</h2></div><label class="vivid-country-picker"><span>Country</span><select id="provider-country">' + countryOptions + '</select></label></div><p class="vivid-muted">No streaming, rental or purchase listings are currently reported for this country.</p><p class="vivid-provider-note">Availability data source: <a href="https://www.justwatch.com/" target="_blank" rel="noopener noreferrer">JustWatch</a> via <a href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer">TMDB</a>.</p></section>';
  }

  return '<section class="vivid-title-section"><div class="vivid-section-heading"><div><span>WHERE TO WATCH</span><h2>Available through providers</h2></div><label class="vivid-country-picker"><span>Country</span><select id="provider-country">' + countryOptions + '</select></label></div><div class="vivid-provider-grid">' +
    groups.map(([label, items]) => '<div class="vivid-provider-group"><h3>' + label + '</h3><div>' + items.slice(0, 6).map((provider) => '<a href="' + escapeHtml(country.link || "#") + '" target="_blank" rel="noopener noreferrer" class="vivid-provider"><img loading="lazy" src="' + getImageUrl(provider.logo_path, "w92") + '" alt=""><span>' + escapeHtml(provider.provider_name) + '</span></a>').join("") + '</div></div>').join("") +
    '</div><p class="vivid-provider-note">Streaming availability data is provided by <a href="https://www.justwatch.com/" target="_blank" rel="noopener noreferrer">JustWatch</a> via <a href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer">TMDB</a> and varies by country. Vivid Cinema does not host or provide titles.</p></section>';
}

function renderSeasons(details, isUpcoming = false) {
  if (media?.media_type !== "tv" || !Array.isArray(details.seasons) || !details.seasons.length) return "";
  const seasons = details.seasons
    .filter((season) => Number.isInteger(Number(season.season_number)) && season.season_number >= 0)
    .sort((a, b) => {
      // Keep regular seasons first; specials remain available without becoming the default.
      if (a.season_number === 0) return 1;
      if (b.season_number === 0) return -1;
      return a.season_number - b.season_number;
    });
  if (!seasons.length) return "";
  const defaultSeason = seasons.find((season) => season.season_number > 0 && Number(season.episode_count) > 0)
    || seasons.find((season) => Number(season.episode_count) > 0)
    || seasons[0];
  return '<section class="vivid-title-section vivid-seasons" aria-labelledby="vivid-seasons-heading"><div class="vivid-section-heading"><div><span>EPISODES</span><h2 id="vivid-seasons-heading">Seasons & episodes</h2></div><label class="vivid-season-picker"><span class="vivid-sr-only">Choose season</span><select id="season-select">' +
    seasons.map((season) => '<option value="' + season.season_number + '"' + (season.season_number === defaultSeason.season_number ? " selected" : "") + '>' + escapeHtml(season.name || (season.season_number === 0 ? "Specials" : ("Season " + season.season_number))) + '</option>').join("") +
    '</select></label></div><div id="episode-list" class="vivid-episode-list" aria-live="polite" aria-busy="true"><p class="vivid-muted">Loading episodes…</p></div></section>';
}

async function loadSeason(id, seasonNumber, isUpcoming = false) {
  const container = $("episode-list");
  if (!container) return;
  const requestId = ++seasonLoadSequence;
  container.setAttribute("aria-busy", "true");
  container.innerHTML = '<p class="vivid-muted">Loading episodes…</p>';
  try {
    const data = await tmdbApi.tvSeason(id, seasonNumber);
    if (requestId !== seasonLoadSequence || !container.isConnected) return;
    const episodes = Array.isArray(data?.episodes) ? data.episodes : [];
    container.innerHTML = episodes.length ? episodes.map((episode) => '<article class="vivid-episode"><div class="vivid-episode-thumb"><img loading="lazy" src="' + getImageUrl(episode.still_path, "w500") + '" alt="" onerror="this.style.visibility=\'hidden\'"></div><div class="vivid-episode-copy"><div class="vivid-episode-line"><strong>Episode ' + Number(episode.episode_number || 0) + '</strong><span>★ ' + (episode.vote_average ? Number(episode.vote_average).toFixed(1) : "—") + '</span></div><h3>' + escapeHtml(episode.name || ("Episode " + episode.episode_number)) + '</h3><small>' + escapeHtml(episode.air_date || "Air date unavailable") + '</small><p>' + escapeHtml(episode.overview || "No episode synopsis is available.") + '</p>' + (isUpcoming ? '<span class="vivid-muted vivid-episode-watch-unavailable">Not released yet</span>' : '<a class="vivid-button vivid-button--secondary vivid-episode-watch" href="' + escapeHtml(buildWatchUrl(media.id, "tv", seasonNumber, episode.episode_number)) + '"><i class="bi bi-play-fill"></i> Play episode</a>') + '</div></article>').join("") : '<p class="vivid-muted">No episodes are listed for this season yet.</p>';
    container.setAttribute("aria-busy", "false");
  } catch (error) {
    if (requestId !== seasonLoadSequence || !container.isConnected) return;
    container.innerHTML = '<p class="vivid-muted">' + escapeHtml(getErrorMessage(error)) + '</p>';
    container.setAttribute("aria-busy", "false");
  }
}

function wireSeasons(details, isUpcoming = false) {
  if (media?.media_type !== "tv") return;
  const select = $("season-select");
  if (!select) return;
  select.addEventListener("change", () => loadSeason(media.id, select.value, isUpcoming));
  loadSeason(media.id, select.value || details.seasons?.find((season) => season.season_number > 0 && season.episode_count > 0)?.season_number || details.seasons?.[0]?.season_number || 0, isUpcoming);
}

function openTrailer(key, name) {
  trailerReturnFocus = document.activeElement;
  if (media) recordBehavior("trailer_started", media, { surface: "title" });
  let modal = $("trailer-modal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "trailer-modal";
    modal.className = "vivid-trailer-modal";
    modal.innerHTML = '<div class="vivid-trailer-dialog" role="dialog" aria-modal="true" aria-labelledby="trailer-modal-title"><div class="vivid-trailer-head"><h2 id="trailer-modal-title"></h2><button id="trailer-close" type="button" aria-label="Close trailer"><i class="bi bi-x-lg"></i></button></div><div class="vivid-trailer-frame"><iframe id="trailer-frame" title="Trailer" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe></div></div>';
    document.body.appendChild(modal);
    modal.addEventListener("click", (event) => { if (event.target === modal) closeTrailer(); });
    $("trailer-close").addEventListener("click", closeTrailer);
  }
  $("trailer-modal-title").textContent = name || "Trailer";
  $("trailer-frame").src = "https://www.youtube.com/embed/" + encodeURIComponent(key) + "?autoplay=1&rel=0";
  modal.classList.add("is-open");
  document.body.classList.add("vivid-modal-open");
  $("trailer-close").focus();
}

function closeTrailer() {
  const modal = $("trailer-modal");
  if (!modal) return;
  $("trailer-frame").src = "";
  modal.classList.remove("is-open");
  document.body.classList.remove("vivid-modal-open");
  if (trailerReturnFocus?.isConnected && typeof trailerReturnFocus.focus === "function") trailerReturnFocus.focus();
  trailerReturnFocus = null;
}

function wireTrailers() {
  document.querySelectorAll("[data-video-key]").forEach((button) => button.addEventListener("click", () => openTrailer(button.dataset.videoKey, button.dataset.videoTitle)));
  if (trailerKeydownBound) return;
  trailerKeydownBound = true;
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeTrailer();
  });
}

function wireProviders(details) {
  const select = $("provider-country");
  if (!select) return;
  select.addEventListener("change", () => {
    setProviderCountry(select.value);
    renderProviderOnly(details, select.value);
  });
}

function renderProviderOnly(details, countryCode) {
  const current = $("provider-country")?.closest(".vivid-title-section");
  if (!current) return;
  const wrapper = document.createElement("div");
  wrapper.innerHTML = renderProviderGroups(details, countryCode);
  current.replaceWith(wrapper.firstElementChild);
  wireProviders(details);
}


function formatAppleRuntime(minutes) {
  const value = Number(minutes || 0);
  if (!value) return "";
  const hours = Math.floor(value / 60);
  const mins = value % 60;
  if (!hours) return mins + " min";
  return hours + " hr" + (mins ? " " + mins + " min" : "");
}

function languageName(details, code) {
  const match = (details?.spoken_languages || []).find((item) => String(item?.iso_639_1 || "").toLowerCase() === String(code || "").toLowerCase());
  return match?.english_name || match?.name || code || "";
}

function getCertification(details, preferredCountry = "US", externalCertification = "") {
  if (externalCertification) return externalCertification;
  const code = String(preferredCountry || "US").toUpperCase();
  if (details?.content_ratings?.results) {
    const exact = details.content_ratings.results.find((item) => item.iso_3166_1 === code && item.rating);
    const us = details.content_ratings.results.find((item) => item.iso_3166_1 === "US" && item.rating);
    return exact?.rating || us?.rating || "";
  }
  return "";
}

function getMovieRatingDetails(details, preferredCountry = "US", releaseData = null) {
  const releases = Array.isArray(releaseData?.results) ? releaseData.results : [];
  const countryCode = String(preferredCountry || "US").toUpperCase();
  const groups = [
    releases.find((item) => item.iso_3166_1 === countryCode),
    releases.find((item) => item.iso_3166_1 === "US")
  ].filter(Boolean);
  for (const group of groups) {
    const release = (group.release_dates || []).find((item) => item.certification);
    if (release?.certification) return {
      rating: String(release.certification),
      note: String(release.note || "").trim()
    };
  }
  return { rating: "", note: "" };
}

function getMovieCertification(details, preferredCountry = "US", releaseData = null) {
  return getMovieRatingDetails(details, preferredCountry, releaseData).rating;
}

function renderCapabilityBadges(details, certification) {
  const score = Number(details?.vote_average || 0);
  const scoreBadge = score > 0 ? '<span class="vivid-title-capability vivid-title-capability--score"><strong>' + Math.round(score * 10) + '%</strong></span>' : "";
  const ratingBadge = certification ? '<span class="vivid-title-capability"><strong>' + escapeHtml(certification) + '</strong></span>' : "";
  const formats = details?.vivid_formats || {};
  const badges = [
    formats.quality === "4K" ? '<span class="vivid-title-capability"><strong>4K</strong></span>' : "",
    formats.dolbyVision ? '<span class="vivid-title-capability vivid-title-capability--icon"><i class="bi bi-circle-fill" aria-hidden="true"></i><strong>Dolby Vision</strong></span>' : "",
    formats.dolbyAtmos ? '<span class="vivid-title-capability vivid-title-capability--icon"><i class="bi bi-circle-fill" aria-hidden="true"></i><strong>Dolby Atmos</strong></span>' : "",
    formats.cc ? '<span class="vivid-title-capability"><strong>CC</strong></span>' : "",
    formats.sdh ? '<span class="vivid-title-capability"><strong>SDH</strong></span>' : "",
    formats.ad ? '<span class="vivid-title-capability"><strong>AD</strong></span>' : ""
  ].join("");
  return '<div class="vivid-title-capabilities" aria-label="Title formats and accessibility">' + scoreBadge + ratingBadge + badges + '</div>';
}

function renderInformation(details, countryCode, externalCertification = "", externalCertificationNote = "") {
  const isTv = media?.media_type === "tv";
  const releaseYear = String(details?.release_date || details?.first_air_date || "").slice(0, 4) || media?.year || "";
  const studio = details?.production_companies?.[0]?.name || "";
  const runtime = isTv
    ? (details?.episode_run_time?.[0] ? formatAppleRuntime(details.episode_run_time[0]) + " per episode" : "")
    : formatAppleRuntime(details?.runtime);
  const certification = isTv
    ? getCertification(details, countryCode, externalCertification)
    : getMovieCertification(details, countryCode, externalCertification);
  const origins = (details?.production_countries || []).map((item) => item?.name).filter(Boolean);
  const originalAudio = languageName(details, details?.original_language);
  const audioLanguages = (details?.spoken_languages || []).map((item) => item?.english_name || item?.name).filter(Boolean);
  const uniqueAudio = [...new Set(audioLanguages)];
  const copyright = details?.vivid_rights || "";
  const infoRows = [
    studio ? '<div class="vivid-title-information-row"><dt>Studio</dt><dd>' + escapeHtml(studio) + '</dd></div>' : "",
    releaseYear ? '<div class="vivid-title-information-row"><dt>Released</dt><dd>' + escapeHtml(releaseYear) + '</dd></div>' : "",
    runtime ? '<div class="vivid-title-information-row"><dt>Run Time</dt><dd>' + escapeHtml(runtime) + '</dd></div>' : "",
    certification ? '<div class="vivid-title-information-row"><dt>Rated</dt><dd>' + escapeHtml(certification) + (externalCertificationNote ? '<span class="vivid-title-rating-note">' + escapeHtml(externalCertificationNote) + '</span>' : "") + '</dd></div>' : "",
    origins.length ? '<div class="vivid-title-information-row"><dt>Regions of Origin</dt><dd>' + escapeHtml(origins.join(", ")) + '</dd></div>' : "",
    copyright ? '<div class="vivid-title-information-row"><dt>Rights</dt><dd>' + escapeHtml(copyright) + '</dd></div>' : ""
  ].join("");
  const languageBlock = [
    originalAudio ? '<div class="vivid-title-language-row"><span>Original Audio</span><strong>' + escapeHtml(originalAudio) + '</strong></div>' : "",
    uniqueAudio.length ? '<div class="vivid-title-language-row"><span>Audio</span><strong>' + escapeHtml(uniqueAudio.join(", ")) + '</strong></div>' : "",
    '<div class="vivid-title-language-row"><span>Subtitles</span><strong>Provider languages vary</strong></div>'
  ].join("");
  return '<section class="vivid-title-section vivid-title-information" aria-labelledby="title-information-heading">' +
    '<div class="vivid-title-information-header"><div><span>INFORMATION</span><h2 id="title-information-heading">Information</h2></div>' + renderCapabilityBadges(details, certification) + '</div>' +
    '<div class="vivid-title-information-grid"><dl>' + infoRows + '</dl><div class="vivid-title-languages"><h3>Languages</h3>' + languageBlock + '</div></div>' +
    '</section>';
}

function renderRecommendationCards(items){
  return items.length
    ? items.map((item)=>'<a class="vivid-similar-card" href="'+escapeHtml(getMediaUrl(item))+'"><img loading="lazy" src="'+getImageUrl(item.poster_path,"w342")+'" alt="'+escapeHtml(item.title)+'"><span>'+escapeHtml(item.title)+'</span><small>★ '+(item.vote_average?item.vote_average.toFixed(1):"—")+'</small></a>').join("")
    : '<p class="vivid-muted">No recommendations available yet.</p>';
}

function isAnimeTitle(details) { return (details?.genres || []).some(g => Number(g?.id) === 16) && String(details?.original_language || "").toLowerCase() === "ja"; }

function render(details, externalCertification = "", externalCertificationNote = "") {
  currentDetails=details;
  media=normalizeMedia(details,route.params.get("type")==="tv"?"tv":"movie");
  recordBehavior("title_opened", media, { surface: "title" });
  window.dispatchEvent(new CustomEvent("vivid:title-ready", { detail: { title: details, media } }));
  const title=media.title;
  const year=media.year||"—";
  const rating=media.vote_average?media.vote_average.toFixed(1):"—";
  const runtime=media.media_type==="tv"
    ? (details.number_of_seasons?details.number_of_seasons+" season"+(details.number_of_seasons===1?"":"s"):"")
    : formatRuntime(details.runtime);
  const genreItems=details.genres||[];
  const genres=genreItems.map((genre)=>'<a href="discover.html?genre='+encodeURIComponent(genre.id)+'&type='+encodeURIComponent(media.media_type)+'">'+escapeHtml(genre.name)+'</a>').join("");
  const cast=(details.credits?.cast||[]).filter((person)=>person.name).slice(0,20);
  const videos=trailerVideos(details);
  const firstTrailer=videos[0];
  const isUpcoming = !isReleasedMedia(details);
  const recommendations=normalizeResults(details.recommendations?.results||[],media.media_type).slice(0,12);
  const similar=normalizeResults(details.similar?.results||[],media.media_type).slice(0,12);
  const related=recommendations.length?recommendations:similar;
  const backdropPath=media.backdrop_path || media.poster_path || "";
  const backdropUrl=media.backdrop_path ? getImageUrl(backdropPath,"w1280") : getImageUrl(backdropPath,"w780");
  const firstSeason=media.media_type==="tv"?(details.seasons?.find((season)=>season.episode_count>0&&season.season_number>=0)?.season_number??1):null;
  const progressKey=media.media_type+":"+media.id;
  const savedProgress=getLatestPlaybackProgress(media.media_type,media.id);
  const resumeSeason=media.media_type==="tv"?Number(savedProgress?.season||firstSeason||1):null;
  const resumeEpisode=media.media_type==="tv"?Number(savedProgress?.episode||1):null;
  const hasResume=Number(savedProgress?.progress||0)>5;
  const titleWatchUrl=buildWatchUrl(media.id,media.media_type,resumeSeason,resumeEpisode,hasResume?savedProgress.progress:null)+(isAnimeTitle(details)?"&anime=1":"");

  const releaseDate = details.release_date || details.first_air_date || "";
  const description = String(media.overview || "").trim() ||
    "Explore " + title + (media.media_type === "tv" ? ", the TV series" : ", the movie") + " on Vivid Cinema. Discover its story, cast, release details, ratings and trailers.";
  const canonicalUrl = new URL(window.location.href);
  canonicalUrl.hash = "";
  const posterImage = media.poster_path ? "https://image.tmdb.org/t/p/w780" + media.poster_path : undefined;
  const socialImage = details.backdrop_path ? "https://image.tmdb.org/t/p/w1280" + details.backdrop_path : posterImage;
  const titleSchema = {
    "@context": "https://schema.org",
    "@type": media.media_type === "tv" ? "TVSeries" : "Movie",
    "name": title,
    "description": description,
    "url": canonicalUrl.href,
    "image": socialImage || posterImage,
    "datePublished": releaseDate || undefined,
    "genre": (details.genres || []).map(genre => genre.name).filter(Boolean),
    "inLanguage": details.original_language || "en",
    "aggregateRating": Number(details.vote_count) > 0 && Number(details.vote_average) > 0 ? {
      "@type": "AggregateRating",
      "ratingValue": Number(details.vote_average).toFixed(1),
      "bestRating": "10",
      "worstRating": "0",
      "ratingCount": Number(details.vote_count)
    } : undefined,
    ...(media.media_type === "movie" && Number(details.runtime) > 0 ? { "duration": "PT" + Math.floor(Number(details.runtime) / 60) + "H" + (Number(details.runtime) % 60) + "M" } : {})
  };
  Object.keys(titleSchema).forEach(key => titleSchema[key] === undefined && delete titleSchema[key]);
  setPageSeo({
    title: title + (releaseDate ? " (" + releaseDate.slice(0, 4) + ")" : "") + (media.media_type === "tv" ? " — TV Series" : " — Movie") + " | Vivid Cinema",
    description,
    canonicalUrl: canonicalUrl.href,
    image: socialImage,
    type: media.media_type === "tv" ? "video.tv_show" : "video.movie",
    structuredData: titleSchema
  });
  const country=getInitialCountry(details);
  $("title-content").innerHTML=
    '<div class="vivid-title-page-artwork" aria-hidden="true" style="--title-page-artwork: url(&quot;' + escapeHtml(backdropUrl) + '&quot;)"></div>'+
    '<section class="vivid-title-info"><div class="vivid-title-info-inner">'+
      '<div class="vivid-title-poster"><img src="'+getImageUrl(media.poster_path,"w500")+'" alt="'+escapeHtml(title)+' poster" onerror="this.onerror=null;this.src=&quot;icons/vivid-icon.svg&quot;"></div>'+
      '<div class="vivid-title-copy"><span class="vivid-title-kicker">'+(media.media_type==="tv"?"TV SERIES":"MOVIE")+'</span><h1>'+escapeHtml(title)+'</h1>'+
      '<div class="vivid-title-meta"><span>'+escapeHtml(year)+'</span>'+(runtime?'<i></i><span>'+escapeHtml(runtime)+'</span>':"")+'<i></i><span>★ '+rating+'</span></div>'+
      '<div class="vivid-title-genres">'+genres+'</div><p>'+escapeHtml(media.overview||"No synopsis is available for this title yet.")+'</p>'+
      '<div class="vivid-title-actions">'+(isUpcoming?'<span class="vivid-title-release-status" role="status"><i class="bi bi-calendar-event"></i> Coming soon · Not released yet</span>':'<a class="vivid-button vivid-button--primary" href="'+escapeHtml(titleWatchUrl)+'"><i class="bi bi-play-fill"></i> '+(hasResume?"Resume":"Watch now")+'</a>')+(firstTrailer?'<button class="vivid-button vivid-button--secondary" id="hero-trailer" type="button"><i class="bi bi-play-circle"></i> Watch trailer</button>':(isUpcoming?'<span class="vivid-muted">Trailer not available yet</span>':""))+(isUpcoming?"":'<button class="vivid-button vivid-button--secondary" id="title-download" type="button"><i class="bi bi-download"></i> Download</button>')+'<a class="vivid-button vivid-button--ghost" href="home.html"><i class="bi bi-arrow-left"></i> Browse more</a></div></div></div></section>'+
    renderLibraryActions()+
    renderInformation(details, country, externalCertification, externalCertificationNote)+
    renderTrailerSection(details)+
    '<section class="vivid-title-section"><div class="vivid-section-heading"><div><span>CAST</span><h2>People in the story</h2></div></div><div class="vivid-cast-grid">'+
      (cast.length?cast.map((person)=>'<a class="vivid-cast" href="person.html?id='+encodeURIComponent(person.id)+'"><img loading="lazy" src="'+getImageUrl(person.profile_path,"w185")+'" alt="'+escapeHtml(person.name)+'"><strong>'+escapeHtml(person.name)+'</strong><small>'+escapeHtml(person.character||"Cast")+'</small></a>').join(""):'<p class="vivid-muted">Cast information is unavailable.</p>')+
    '</div></section>'+renderSeasons(details,isUpcoming)+renderProviderGroups(details,country)+
    '<section class="vivid-title-section"><div class="vivid-section-heading"><div><span>RECOMMENDED</span><h2>More like this</h2></div></div><div class="vivid-similar" id="recommendation-rail">'+renderRecommendationCards(related)+'</div></section>';

  upsertLibraryItem("history",libraryItem());
  wireSeasons(details, isUpcoming);wireProviders(details);wireTrailers();wireLibraryActions();
  $("recommendation-rail")?.addEventListener("click", event => {
    const link = event.target.closest("a");
    if (!link) return;
    const url = new URL(link.href, window.location.href);
    const id = url.searchParams.get("id");
    const type = url.searchParams.get("type") || "movie";
    const item = related.find(candidate => String(candidate.id) === String(id) && String(candidate.media_type || "movie") === type);
    if (item) recordBehavior("recommendation_clicked", item, { surface: "title" });
  });
  if(firstTrailer)$("hero-trailer").addEventListener("click",()=>openTrailer(firstTrailer.key,firstTrailer.name||"Trailer"));
  if (!isUpcoming) $("title-download")?.addEventListener("click", () => openTitleDownload());
}

function closeTitleDownload() {
  titleDownloadAbortController?.abort();
  titleDownloadAbortController = null;
  const modal = $("title-download-modal");
  if (!modal) return;
  modal.remove();
  titleDownloadUnsubscribers.forEach(unsubscribe => { try { unsubscribe?.(); } catch {} });
  titleDownloadUnsubscribers = [];
  activeTitleDownloadIds.clear();
  activeTitleDownloadControls.clear();
  document.body.classList.remove("vivid-modal-open");
  if (titleDownloadReturnFocus?.isConnected && typeof titleDownloadReturnFocus.focus === "function") titleDownloadReturnFocus.focus();
  titleDownloadReturnFocus = null;
}

function titleDownloadMedia() {
  const anime = new URLSearchParams(location.search).get("anime") === "1" ||
    (currentDetails?.original_language === "ja" && currentDetails?.genres?.some(genre => Number(genre.id) === 16));
  return {
    id: String(media?.id || ""),
    media_type: media?.media_type === "tv" ? "tv" : "movie",
    title: String(media?.title || ""),
    originalTitle: String(currentDetails?.original_name || currentDetails?.original_title || ""),
    year: String(currentDetails?.release_date || currentDetails?.first_air_date || "").slice(0, 4) || String(media?.year || ""),
    imdbId: String(currentDetails?.external_ids?.imdb_id || ""),
    isAnime: anime
  };
}

function formatDownloadBytes(value) {
  let bytes = Math.max(0, Number(value) || 0);
  const units = ["B", "KB", "MB", "GB", "TB"];
  let index = 0;
  while (bytes >= 1024 && index < units.length - 1) { bytes /= 1024; index += 1; }
  return bytes.toFixed(index ? 1 : 0) + " " + units[index];
}

async function vividDownloadRequest(action, payload = {}, signal) {
  // Firebase initialization includes remote configuration loading. Keep it out
  // of the title-page startup path; Auth is only needed after a visitor taps Download.
  const { auth } = await import("./firebase.js");
  if (!auth.currentUser && typeof auth.authStateReady === "function") await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in to Vivid to download this title.");
  const idToken = await user.getIdToken();
  const response = await fetch("/api/downloads/service", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + idToken,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify({ action, ...payload }),
    credentials: "same-origin",
    cache: "no-store",
    signal
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(String(result.error || "The download service could not complete this request."));
    error.code = String(result.code || "download-service-error");
    error.status = response.status;
    throw error;
  }
  return result;
}

function setDownloadProgress(progress, text, status, job) {
  const percent = job.fileSize > 0 ? Math.min(100, Math.round(job.downloadedBytes / job.fileSize * 100)) : 0;
  if (progress) {
    progress.hidden = false;
    progress.max = 100;
    progress.value = percent;
    progress.setAttribute("aria-label", "Download progress");
    progress.setAttribute("aria-valuetext", percent + "% complete");
  }
  if (text) {
    text.hidden = false;
    text.setAttribute("role", "status");
    text.setAttribute("aria-live", "polite");
    const speed = job.downloadSpeed > 0 ? " · " + formatDownloadBytes(job.downloadSpeed) + "/s" : "";
    text.textContent = job.state === "ready" ? "100% · Ready" : percent + "%" + speed;
  }
  if (status) {
    const labels = {
      resolving: "Preparing the torrent…",
      queued: "Download queued…",
      downloading: "Downloading…",
      verifying: "Finishing and checking the file…",
      ready: "Your file is ready."
    };
    status.textContent = (labels[job.state] || "Downloading…") + (job.fileName ? " " + job.fileName : "");
  }
}

function waitForDownloadPoll(signal, delay = 2200) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Download polling stopped.", "AbortError"));
    const timer = window.setTimeout(done, delay);
    function done() {
      signal?.removeEventListener("abort", abort);
      resolve();
    }
    function abort() {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(new DOMException("Download polling stopped.", "AbortError"));
    }
    signal?.addEventListener("abort", abort, { once: true });
  });
}

async function monitorGopeedDownload(job, controls, signal) {
  let current = job;
  while (!signal.aborted) {
    setDownloadProgress(controls.progress, controls.progressText, controls.status, current);
    if (current.state === "ready") {
      const delivery = await vividDownloadRequest("token", { jobId: current.id }, signal);
      const link = document.createElement("a");
      link.href = delivery.url;
      link.download = current.fileName || "Vivid-Cinema-download";
      link.hidden = true;
      document.body.appendChild(link);
      link.click();
      link.remove();
      if (controls.status) controls.status.textContent = "Your file is ready. Your browser download has started.";
      if (controls.button) {
        controls.button.innerHTML = '<i class="bi bi-check2" aria-hidden="true"></i>';
        controls.button.setAttribute("aria-label", "Download started");
        controls.button.disabled = true;
      }
      if (controls.cancel) controls.cancel.hidden = true;
      return;
    }
    if (["failed", "cancelled", "expired"].includes(current.state)) {
      throw new Error(current.errorMessage || "This download could not be completed.");
    }
    await waitForDownloadPoll(signal);
    current = await vividDownloadRequest("status", { jobId: current.id }, signal);
  }
}

async function startVividGopeedDownload(release, downloadMedia, mode, season, episode, controls, signal) {
  const mediaKind = downloadMedia.media_type === "tv" ? "episode" : "movie";
  if (mediaKind === "episode" && mode !== "episode") {
    throw new Error("Choose one episode. Season-pack downloads are not supported.");
  }
  if (!release.magnet) throw new Error("This release does not contain a supported torrent link.");
  if (controls.status) controls.status.textContent = "Checking the selected release…";
  const resolved = await vividDownloadRequest("resolve", { magnet: release.magnet }, signal);
  const selected = selectSingleVideoFile(resolved.files, {
    mediaKind,
    season: mediaKind === "episode" ? season : undefined,
    episode: mediaKind === "episode" ? episode : undefined
  });
  if (!selected) {
    throw new Error(mediaKind === "episode"
      ? "This release doesn't contain a clearly matching file for the selected episode. Try another release."
      : "This release doesn't contain a selectable video file.");
  }
  const job = await vividDownloadRequest("create", {
    magnet: release.magnet,
    selectedFileIndex: selected.index,
    mediaKind,
    idempotencyKey: crypto.randomUUID()
  }, signal);
  if (controls.status) controls.status.textContent = "Download started · " + selected.name;
  const monitor = new AbortController();
  controls.cancel.hidden = false;
  controls.cancel.onclick = async () => {
    controls.cancel.disabled = true;
    try {
      await vividDownloadRequest("cancel", { jobId: job.id });
      monitor.abort();
      if (controls.status) controls.status.textContent = "Download cancelled.";
      if (controls.button) {
        controls.button.disabled = false;
        controls.button.innerHTML = '<i class="bi bi-arrow-clockwise" aria-hidden="true"></i>';
        controls.button.setAttribute("aria-label", "Download cancelled — try again");
      }
    } catch (error) {
      if (controls.status) controls.status.textContent = error.message || "Could not cancel this download.";
      controls.cancel.disabled = false;
    }
  };
  try {
    await monitorGopeedDownload(job, controls, monitor.signal);
  } catch (error) {
    error.vividGopeedJobCreated = true;
    if (!monitor.signal.aborted) {
      await vividDownloadRequest("cancel", { jobId: job.id }).catch(() => {});
    }
    throw error;
  } finally {
    controls.cancel.hidden = true;
    controls.cancel.disabled = false;
  }
}

async function startBrowserDownloadFallback(release, downloadMedia, controls, signal, primaryError) {
  const provider = getBrowserDownloadProvider();
  if (!provider || typeof provider.start !== "function") throw primaryError;
  if (controls.status) controls.status.textContent = "Connecting to Vivid download services…";
  if (controls.cancel) {
    controls.cancel.hidden = false;
    controls.cancel.disabled = false;
    controls.cancel.onclick = () => titleDownloadAbortController?.abort();
  }
  const result = await provider.start(release, downloadMedia, {
    signal,
    onProgress(progress = {}) {
      const percent = Math.max(0, Math.min(100, Number(progress.percent) || 0));
      if (controls.progress) {
        controls.progress.hidden = false;
        controls.progress.max = 100;
        controls.progress.value = percent;
        controls.progress.setAttribute("aria-valuetext", Math.round(percent) + "% complete");
      }
      if (controls.progressText) {
        controls.progressText.hidden = false;
        const speed = Number(progress.speed) > 0 ? " · " + formatDownloadBytes(progress.speed) + "/s" : "";
        controls.progressText.textContent = Math.round(percent) + "%" + speed;
      }
      if (controls.status && progress.status) {
        const labels = { connecting: "Connecting to peers…", downloading: "Downloading directly in your browser…", complete: "Download saved by your browser." };
        controls.status.textContent = labels[progress.status] || "Preparing browser download…";
      }
    }
  });
  if (controls.status) controls.status.textContent = "Download saved by your browser.";
  if (controls.button) {
    controls.button.innerHTML = '<i class="bi bi-check2" aria-hidden="true"></i>';
    controls.button.setAttribute("aria-label", "Download complete");
    controls.button.disabled = true;
  }
  if (controls.cancel) controls.cancel.hidden = true;
  return result;
}

function updateDesktopTitleDownload(snapshot) {
  const id = String(snapshot?.id || "");
  const controls = activeTitleDownloadControls.get(id);
  if (!id || !controls) return;
  const percent = Math.max(0, Math.min(100, Number(snapshot.progress) || 0));
  if (controls.progress) {
    controls.progress.hidden = false;
    controls.progress.max = 100;
    controls.progress.value = snapshot.status === "completed" ? 100 : percent;
    controls.progress.setAttribute("aria-valuetext", Math.round(percent) + "% complete");
  }
  if (controls.progressText) {
    controls.progressText.hidden = false;
    const speed = Number(snapshot.speed) > 0 ? " · " + formatDownloadBytes(snapshot.speed) + "/s" : "";
    controls.progressText.textContent = snapshot.status === "completed" ? "100% · Ready" : Math.round(percent) + "%" + speed;
  }
  if (snapshot.status === "completed") {
    if (controls.status) controls.status.textContent = "Download complete — saved in Vivid Downloads.";
    if (controls.button) {
      controls.button.innerHTML = '<i class="bi bi-check2" aria-hidden="true"></i>';
      controls.button.setAttribute("aria-label", "Download complete");
      controls.button.disabled = true;
    }
    if (controls.cancel) controls.cancel.hidden = true;
    return;
  }
  if (snapshot.status === "failed") {
    if (controls.status) controls.status.textContent = snapshot.error || "This download failed. You can try again.";
    if (controls.button) {
      controls.button.disabled = false;
      controls.button.innerHTML = '<i class="bi bi-arrow-clockwise" aria-hidden="true"></i>';
      controls.button.setAttribute("aria-label", "Try download again");
    }
    if (controls.cancel) controls.cancel.hidden = true;
    return;
  }
  if (snapshot.status === "paused") {
    if (controls.status) controls.status.textContent = "Download paused in Vivid Downloads.";
    if (controls.cancel) controls.cancel.hidden = false;
    return;
  }
  if (controls.status) {
    const phase = snapshot.phase || (snapshot.status === "queued" ? "Queued" : "Downloading");
    controls.status.textContent = phase + " · " + Math.round(percent) + "%";
  }
}
async function startDesktopTitleDownload(release, downloadMedia, controls) {
  const desktop = window.vividDownloads;
  if (!desktop?.available || typeof desktop.start !== "function") {
    throw new Error("The Vivid Windows download engine is unavailable. Restart Vivid Cinema and try again.");
  }
  if (downloadMedia.media_type === "tv" &&
      (!Number.isInteger(Number(downloadMedia.season)) || !Number.isInteger(Number(downloadMedia.episode)))) {
    throw new Error("Choose one episode before starting the download.");
  }
  controls.status.textContent = "Adding to Vivid Downloads…";
  const job = await desktop.start(release, downloadMedia);
  if (!job?.id) throw new Error("Vivid could not create the download job.");
  const id = String(job.id);
  activeTitleDownloadIds.add(id);
  activeTitleDownloadControls.set(id, controls);
  controls.cancel.hidden = false;
  controls.cancel.disabled = false;
  controls.cancel.onclick = async () => {
    controls.cancel.disabled = true;
    try {
      await desktop.control(id, "cancel");
      activeTitleDownloadIds.delete(id);
      activeTitleDownloadControls.delete(id);
      controls.status.textContent = "Download cancelled.";
      controls.progress.hidden = true;
      controls.progressText.hidden = true;
      controls.button.disabled = false;
      controls.button.innerHTML = '<i class="bi bi-arrow-clockwise" aria-hidden="true"></i>';
      controls.button.setAttribute("aria-label", "Try download again");
      controls.cancel.hidden = true;
    } catch (error) {
      controls.status.textContent = error?.message || "Vivid could not cancel this download.";
      controls.cancel.disabled = false;
    }
  };
  // The engine can emit its first progress event before start() resolves.
  // Read the authoritative snapshot after registering the returned job ID.
  const snapshots = await desktop.list();
  const current = snapshots.find(item => String(item.id) === id);
  if (current) updateDesktopTitleDownload(current);
  else controls.status.textContent = job.status === "queued"
    ? "Added to Vivid Downloads. Waiting for an engine slot…"
    : "Download started in Vivid Downloads.";
  return job;
}

async function runTitleDownloadSearch(mode, season = null, episode = null) {
  const status = $("title-download-status");
  const results = $("title-download-results");
  if (!status || !results) return;
  titleDownloadAbortController?.abort();
  titleDownloadAbortController = new AbortController();
  const searchSignal = titleDownloadAbortController.signal;
  status.textContent = "Finding available versions…";
  status.dataset.state = "loading";
  results.replaceChildren();
  try {
    const mediaInfo = titleDownloadMedia();
    const request = {
      media: mediaInfo,
      mode,
      season,
      episode,
      imdbId: mediaInfo.imdbId,
      isAnime: mediaInfo.isAnime,
      signal: searchSignal
    };
    const releases = window.vividDownloads?.available && typeof window.vividDownloads.search === "function"
      ? (await window.vividDownloads.search(buildTitleDownloadQuery(request))).filter(release => matchesTitleDownloadSelection(request, release))
      : await searchTitleDownloadReleases(getBrowserDownloadProvider(), request);
    if (!releases.length) {
      status.dataset.state = "empty";
      status.textContent = "No versions found. Try another quality or come back later.";
      return;
    }
    status.textContent = releases.length + " versions found. Choose a quality.";
    status.dataset.state = "ready";
    const resultsHead = document.createElement("div");
    resultsHead.className = "vivid-download-results-head";
    const resultsTitle = document.createElement("strong");
    resultsTitle.textContent = "Available releases";
    const resultsCount = document.createElement("span");
    resultsCount.textContent = releases.length + " found";
    const sortSelect = document.createElement("select");
    sortSelect.className = "vivid-download-sort-select";
    sortSelect.setAttribute("aria-label", "Sort download releases");
    sortSelect.innerHTML = '<option value="quality">Best quality</option><option value="size">Largest file</option>';
    resultsHead.append(resultsTitle, resultsCount, sortSelect);
    sortSelect.addEventListener("change", () => {
      const cards = [...results.querySelectorAll(".vivid-download-release")];
      cards.sort((a, b) => sortSelect.value === "size"
        ? Number(b.dataset.sizeBytes || 0) - Number(a.dataset.sizeBytes || 0)
        : Number(b.dataset.qualityScore || 0) - Number(a.dataset.qualityScore || 0));
      cards.forEach(card => results.appendChild(card));
    });
    results.appendChild(resultsHead);
    releases.forEach(release => {
      const card = document.createElement("article");
      card.className = "vivid-download-release";
      const copy = document.createElement("div");
      copy.className = "vivid-download-release-copy";
      const heading = document.createElement("strong");
      heading.textContent = String(release.title || (mode === "episode"
        ? String(mediaInfo.title || "Series") + " · S" + String(season).padStart(2, "0") + "E" + String(episode).padStart(2, "0")
        : String(mediaInfo.title || "Movie")));
      const meta = document.createElement("div");
      meta.className = "vivid-download-release-meta";
      const quality = release.quality || parseReleaseQuality(release.title);
      const size = release.size || (release.sizeBytes ? formatDownloadBytes(release.sizeBytes) : "");
      const qualityScore = Number(String(quality || "").match(/(2160|1440|1080|720|480|360)/)?.[1] || 0);
      card.dataset.qualityScore = String(qualityScore);
      card.dataset.sizeBytes = String(Number(release.sizeBytes) || 0);
      const format = String(release.filename || release.title || "").match(/\.([a-z0-9]{2,5})(?:$|[?#])/i)?.[1]?.toUpperCase() || "";
      const addChip = (label, kind) => {
        if (!label) return;
        const chip = document.createElement("span");
        chip.className = "vivid-download-chip" + (kind ? " vivid-download-chip--" + kind : "");
        chip.textContent = label;
        meta.appendChild(chip);
      };
      addChip(quality, "quality");
      addChip(size, "size");
      addChip(format, "format");
      if (isDirectDownload(release)) addChip("DIRECT", "direct");
      copy.append(heading, meta);
      const progress = document.createElement("progress");
      progress.className = "vivid-download-progress";
      progress.max = 100;
      progress.value = 0;
      progress.setAttribute("aria-label", "Download progress");
      progress.hidden = true;
      const progressText = document.createElement("span");
      progressText.className = "vivid-download-progress-text";
      progressText.hidden = true;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "vivid-download-release-action";
      button.setAttribute("aria-label", "Download " + String(quality || "selected release"));
      button.innerHTML = '<i class="bi bi-download" aria-hidden="true"></i>';
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "vivid-download-release-cancel";
      cancel.textContent = "Cancel download";
      cancel.hidden = true;
      card.append(copy, button, progress, progressText);
      button.addEventListener("click", async () => {
        button.disabled = true;
        button.innerHTML = '<i class="bi bi-arrow-repeat" aria-hidden="true"></i>';
        button.setAttribute("aria-label", "Preparing download");
        const selectedEpisode = $("title-download-episode");
        const episodeTitle = selectedEpisode?.selectedOptions?.[0]?.textContent || "";
        const downloadMedia = {
          ...mediaInfo,
          ...(mode === "episode" ? { season: Number(season), episode: Number(episode), episodeTitle } : {})
        };
        try {
          if (isDirectDownload(release)) {
            const directUrl = new URL("/api/downloads/direct", window.location.origin);
            directUrl.searchParams.set("url", release.downloadUrl);
            directUrl.searchParams.set("filename", release.filename || release.title || mediaInfo.title || "Vivid-Cinema-download");
            const link = document.createElement("a");
            link.href = directUrl.href;
            link.rel = "noopener noreferrer";
            link.hidden = true;
            document.body.appendChild(link);
            link.click();
            link.remove();
            button.innerHTML = '<i class="bi bi-check2" aria-hidden="true"></i>';
            button.setAttribute("aria-label", "Download opened");
            status.textContent = "Your browser is opening the file.";
            return;
          }
          titleDownloadAbortController?.abort();
          titleDownloadAbortController = new AbortController();
          const activeSignal = titleDownloadAbortController.signal;
          button.innerHTML = '<i class="bi bi-arrow-repeat" aria-hidden="true"></i>';
          button.setAttribute("aria-label", "Starting download");
          progress.hidden = false;
          progressText.hidden = false;
          cancel.hidden = false;
          const controls = { button, cancel, progress, progressText, status };
          await startDesktopTitleDownload(release, downloadMedia, controls);
        } catch (error) {
          if (error?.name === "AbortError") {
            status.textContent = "Download request cancelled.";
          } else {
            console.warn("Vivid Gopeed download failed:", error);
            status.textContent = error?.message || "This version couldn't be downloaded. Try another release.";
          }
          button.disabled = false;
          button.innerHTML = '<i class="bi bi-arrow-clockwise" aria-hidden="true"></i>';
          button.setAttribute("aria-label", "Try download again");
          cancel.hidden = true;
        }
      });
      card.append(cancel);
      results.appendChild(card);
    });
  } catch (error) {
    if (error?.name === "AbortError") return;
    status.dataset.state = "error";
    console.warn("Vivid download search failed:", error);
    status.textContent = error?.message || "We couldn't search for downloads right now. Please try again.";
  }
}

async function loadTitleDownloadEpisodes() {
  const seasonSelect = $("title-download-season");
  const episodeSelect = $("title-download-episode");
  const status = $("title-download-status");
  if (!seasonSelect || !episodeSelect) return;
  episodeSelect.replaceChildren();
  if (!seasonSelect.value) {
    if (status) status.textContent = "No released seasons are listed for this series.";
    return;
  }
  if (status) status.textContent = "Loading season episodes…";
  try {
    const data = await tmdbApi.tvSeason(media.id, Number(seasonSelect.value));
    for (const episode of Array.isArray(data?.episodes) ? data.episodes : []) {
      const option = document.createElement("option");
      option.value = String(episode.episode_number);
      option.textContent = "Episode " + episode.episode_number + " — " + String(episode.name || "Untitled episode");
      episodeSelect.appendChild(option);
    }
    if (status) status.textContent = episodeSelect.options.length ? "Choose an episode to find available releases." : "No episodes are listed for this season.";
  } catch (error) {
    if (status) status.textContent = String(error?.message || "Could not load this season.");
  }
}

function openTitleDownload() {
  if (!media) return;
  if (!window.vividDownloads?.available) {
    window.alert("Downloads are currently available only in the Vivid Cinema Windows app.");
    return;
  }
  // All new download selection remains on this title page for every platform.
  closeTitleDownload();
  const modal = document.createElement("div");
  modal.id = "title-download-modal";
  modal.className = "vivid-title-download-modal";
  const seasons = (currentDetails?.seasons || [])
    .filter(item => Number.isInteger(Number(item.season_number)) && Number(item.season_number) >= 0 && Number(item.episode_count) > 0)
    .sort((a,b) => Number(a.season_number) === 0 ? 1 : Number(b.season_number) === 0 ? -1 : Number(a.season_number) - Number(b.season_number));
  const seasonOptions = seasons.map(item => '<option value="' + Number(item.season_number) + '">' + escapeHtml(item.name || ("Season " + item.season_number)) + '</option>').join("");
  titleDownloadReturnFocus = document.activeElement;
  const backdrop = media.backdrop_path ? getImageUrl(media.backdrop_path, "w1280") : "";
  modal.innerHTML = '<section class="vivid-title-download-dialog" role="dialog" aria-modal="true" aria-labelledby="title-download-heading">' +
    '<div class="vivid-download-hero">' + (backdrop ? '<img class="vivid-download-hero-art" src="' + escapeHtml(backdrop) + '" alt="" fetchpriority="high">' : '') +
    '<div class="vivid-download-hero-copy"><span class="vivid-download-eyebrow">VIVID DOWNLOADS</span><h2 id="title-download-heading">' + escapeHtml(media.title) + '</h2><p>Choose your quality. We’ll handle the rest.</p></div></div>' +
    '<button type="button" class="vivid-download-close" id="title-download-close" aria-label="Close download"><i class="bi bi-x-lg"></i></button>' +
    '<div class="vivid-download-body"><div class="vivid-download-discovery">' +
    (media.media_type === "tv"
      ? '<div class="vivid-title-download-controls"><label>Season<select id="title-download-season">' + seasonOptions + '</select></label><label>Episode<select id="title-download-episode"><option value="">Loading episodes…</option></select></label></div><div class="vivid-title-download-actions"><button class="vivid-download-search-button" type="button" id="title-download-episode-search"><i class="bi bi-search" aria-hidden="true"></i> Find episode downloads</button></div>'
      : '<p class="vivid-download-intro">Search across available releases and compare quality, file size and format before downloading.</p><div class="vivid-title-download-actions"><button class="vivid-download-search-button" type="button" id="title-download-movie-search"><i class="bi bi-search" aria-hidden="true"></i> Find download links</button></div>') +
    '</div><p id="title-download-status" class="vivid-title-download-status" role="status" aria-live="polite">Ready when you are.</p><div id="title-download-results" class="vivid-title-download-results"></div>' +
    '<p class="vivid-title-download-note">One movie or one episode per download · Managed in Vivid Downloads and available in My Downloads.</p></div></section>';
  document.body.appendChild(modal);
  document.body.classList.add("vivid-modal-open");
  if (window.vividDownloads?.available) {
    const updateStatus = snapshot => {
      if (!snapshot?.id || !activeTitleDownloadIds.has(String(snapshot.id))) return;
      updateDesktopTitleDownload(snapshot);
    };
    const onProgress = window.vividDownloads.onProgress?.(updateStatus);
    const onComplete = window.vividDownloads.onComplete?.(updateStatus);
    const onError = window.vividDownloads.onError?.(payload => {
      if (!payload?.id || !activeTitleDownloadIds.has(String(payload.id))) return;
      const controls = activeTitleDownloadControls.get(String(payload.id));
      if (controls?.status) controls.status.textContent = String(payload.message || "This download failed.");
      if (controls?.button) {
        controls.button.disabled = false;
        controls.button.innerHTML = '<i class="bi bi-arrow-clockwise" aria-hidden="true"></i>';
        controls.button.setAttribute("aria-label", "Try download again");
      }
      if (controls?.cancel) controls.cancel.hidden = true;
    });
    titleDownloadUnsubscribers = [onProgress, onComplete, onError].filter(value => typeof value === "function");
  }
  modal.addEventListener("click", event => { if (event.target === modal) closeTitleDownload(); });
  modal.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeTitleDownload();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...modal.querySelectorAll('button:not([disabled]):not([hidden]),select:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])')]
      .filter(element => element.getClientRects().length);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  $("title-download-close").addEventListener("click", closeTitleDownload);
  $("title-download-movie-search")?.addEventListener("click", () => runTitleDownloadSearch("title"));
  $("title-download-season")?.addEventListener("change", loadTitleDownloadEpisodes);
  $("title-download-episode-search")?.addEventListener("click", () => {
    const season = $("title-download-season")?.value;
    const episode = $("title-download-episode")?.value;
    if (!season || !episode) {
      const status = $("title-download-status");
      if (status) status.textContent = "Choose an episode first.";
      return;
    }
    runTitleDownloadSearch("episode", season, episode);
  });
  if (media.media_type === "tv") void loadTitleDownloadEpisodes();
  $("title-download-close").focus();
}
function renderPersonPage(person) {
  const personName = String(person?.name || "Cast and crew").trim();
  const personDescription = String(person?.biography || "").trim().slice(0, 260) ||
    "Explore " + personName + "'s filmography, movie credits and television work on Vivid Cinema.";
  const personImage = person?.profile_path ? "https://image.tmdb.org/t/p/w500" + person.profile_path : undefined;
  const personUrl = new URL(window.location.href);
  personUrl.hash = "";
  setPageSeo({
    title: personName + " — Movies, TV Shows & Biography | Vivid Cinema",
    description: personDescription,
    canonicalUrl: personUrl.href,
    image: personImage,
    type: "profile",
    structuredData: {
      "@context": "https://schema.org",
      "@type": "Person",
      "name": personName,
      "description": personDescription,
      "url": personUrl.href,
      ...(personImage ? { "image": personImage } : {}),
      ...(person?.known_for_department ? { "jobTitle": person.known_for_department } : {})
    }
  });
  const cast = Array.isArray(person?.combined_credits?.cast) ? person.combined_credits.cast : [];
  const crew = Array.isArray(person?.combined_credits?.crew) ? person.combined_credits.crew : [];
  const department = String(person?.known_for_department || "").toLowerCase();
  const source = department === "acting" ? cast
    : department === "directing" || department === "writing"
      ? crew.filter(item => String(item.department || "").toLowerCase() === department ||
          String(item.job || "").toLowerCase().includes(department === "directing" ? "director" : "writer"))
      : [...cast, ...crew];
  const unique = new Map();
  const score = value => (Number(value.popularity) || 0) +
    Math.log10(1 + Math.max(0, Number(value.vote_count) || 0)) * 8 +
    (Number(value.vote_average) || 0) * 1.5;
  for (const item of source) {
    if (!item?.id || !item?.media_type || !item?.poster_path || !(item?.title || item?.name)) continue;
    const key = item.media_type + ":" + item.id;
    const previous = unique.get(key);
    if (!previous || score(item) > score(previous)) unique.set(key, item);
  }
  const credits = [...unique.values()].sort((a,b) => score(b) - score(a)).slice(0,24);
  const known = crew.filter(item => item?.job || item?.department).slice(0,8);
  const creditsHtml = credits.map((item) => {
    const type = item.media_type === "tv" ? "tv" : "movie";
    const name = item.title || item.name || "Untitled";
    const year = String(item.release_date || item.first_air_date || "").slice(0,4);
    return '<a class="vivid-card vivid-card--poster" href="title.html?id='+encodeURIComponent(item.id)+'&type='+type+'"><div class="vivid-card-media"><img loading="lazy" src="'+getImageUrl(item.poster_path,"w342")+'" alt="'+escapeHtml(name)+'"></div><div class="vivid-card-info"><strong class="vivid-card-title">'+escapeHtml(name)+'</strong><small class="vivid-card-sub">'+escapeHtml(year)+'</small></div></a>';
  }).join("");
  const bio = String(person?.biography || "").trim();
  const jobs = known.map((item) => escapeHtml(item.job || item.department || "Crew")).filter(Boolean).slice(0,4).join(" · ");
  $("title-content").innerHTML =
    '<section class="vivid-person-hero"><div class="vivid-person-photo"><img src="'+getImageUrl(person.profile_path,"w342")+'" alt="'+escapeHtml(person.name||"Person")+'"></div><div class="vivid-person-copy"><span>CAST & CREW</span><h1>'+escapeHtml(person.name||"Person")+'</h1><p>'+escapeHtml(person.known_for_department||"Actor")+(jobs ? " · "+jobs : "")+'</p></div></section>'+
    (bio ? '<section class="vivid-title-section vivid-person-bio"><div class="vivid-section-heading"><div><span>BIOGRAPHY</span><h2>About '+escapeHtml(person.name||"them")+'</h2></div></div><p>'+escapeHtml(bio)+'</p></section>' : '')+
    '<section class="vivid-title-section"><div class="vivid-section-heading"><div><span>ON VIVID</span><h2>Known for</h2></div></div><div class="vivid-cast-grid vivid-person-grid">'+(creditsHtml || '<p class="vivid-muted">No credits available.</p>')+'</div></section>';
}
async function init() {
  const personId = route.params.get("person");
  if (personId) {
    try {
      const person = await tmdbApi.personDetails(personId);
      renderPersonPage(person);
    } catch (error) {
      renderError(getErrorMessage(error));
    }
    return;
  }
  const id = route.params.get("id");
  const type = route.params.get("type") === "tv" ? "tv" : "movie";
  if (!id) return renderError("This title link is missing its media ID.");
  try {
    // Paint the title page from the lightweight metadata endpoint first. This avoids
    // making the first screen wait for credits, videos, providers and recommendations.
    const basic = type === "tv" ? await tmdbApi.tvDetailsBasic(id) : await tmdbApi.movieDetailsBasic(id);
    if (!await isTitleAllowed({ ...basic, id, media_type: type })) { renderParentalBlock($("title-content"), basic?.name || basic?.title || "This title"); return; }
    render(basic);
    // Enrich the page in the background without blocking the first meaningful paint.
    void (async () => {
      try {
        const [enriched, certificationData] = await Promise.all([
          type === "tv" ? tmdbApi.tvDetails(id) : tmdbApi.movieDetails(id),
          type === "tv" ? tmdbApi.tvContentRatings(id) : tmdbApi.movieReleaseDates(id)
        ]);
        const preferredCountry = getProviderCountry();
        const certification = type === "tv" ? (certificationData?.results?.find(item=>item.iso_3166_1===preferredCountry&&item.rating)?.rating || certificationData?.results?.find(item=>item.iso_3166_1==="US"&&item.rating)?.rating || "") : (certificationData?.results?.find(item=>item.iso_3166_1===preferredCountry)?.release_dates?.find(item=>item.certification)?.certification || certificationData?.results?.find(item=>item.iso_3166_1==="US")?.release_dates?.find(item=>item.certification)?.certification || "");
        if (!await isTitleAllowed({ ...enriched, id, media_type: type }, { certification })) { renderParentalBlock($("title-content"), enriched?.name || enriched?.title || "This title"); return; }
        if (enriched.recommendations?.results) enriched.recommendations.results = await filterAllowedTitles(enriched.recommendations.results.map(item => ({ ...item, media_type: type })));
        if (enriched.similar?.results) enriched.similar.results = await filterAllowedTitles(enriched.similar.results.map(item => ({ ...item, media_type: type })));
        const ratingDetails = type === "tv"
          ? { rating: getCertification(enriched, preferredCountry), note: "" }
          : getMovieRatingDetails(enriched, preferredCountry, certificationData);
        render(enriched, ratingDetails.rating, ratingDetails.note);
      } catch (error) {
        console.warn("Vivid title enrichment unavailable:", error);
      }
    })();
  } catch (error) {
    renderError(getErrorMessage(error));
  }
}

function refreshLibraryActions() {
  if (!media) return;
  const current = document.querySelector(".vivid-title-library-actions");
  if (!current) return;
  const wrapper = document.createElement("div");
  wrapper.innerHTML = renderLibraryActions();
  current.replaceWith(wrapper.firstElementChild);
  wireLibraryActions();
}

document.addEventListener("DOMContentLoaded", () => {
  // Title rendering must never wait on Firebase Auth/Firestore.
  // Library synchronization continues in the background so a slow or unavailable
  // auth session cannot leave the title page stuck on its loading state.
  init();
  void startLibrarySync()
    .then(() => refreshLibraryActions())
    .catch((error) => console.warn("Vivid library sync unavailable:", error));
});