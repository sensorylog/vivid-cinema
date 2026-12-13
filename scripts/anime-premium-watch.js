import { tmdbApi } from "./tmdb.js";
import { isTitleAllowed, renderParentalBlock } from "./parental-controls.js";
import { getImageUrl } from "./media.js";
import { escapeHtml } from "./utils.js";
import { isAnimeMetadata } from "./anime-eligibility.js";
import { resolveAnimeIds } from "./playback/anime-id-resolver.js";
import { resolveAnimePremiumProviderOptions } from "./playback/anime-premium-providers.js";
import { getLocalLibrary, upsertLibraryItem } from "./library.js";
import { savePlaybackProgress, completePlaybackProgress, flushPlaybackProgress } from "./recommendations.js";

const $ = id => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const mediaType = params.get("type") === "movie" ? "movie" : "tv";
const rawId = params.get("id") || "";
const titleId = /^\d{1,12}$/.test(rawId) ? rawId : "";
let currentUser = null;
let titleDetails = null;
let seasonDetails = null;
let activeEpisodes = [];
let activeEpisodeIndex = 0;
let seasonRequest = 0;
let playbackRequestId = 0;
let providerRequestId = 0;
let currentPlaybackSessionId = "";
let playbackExpiryTimer = null;
let providerLoadTimer = null;
let activeProviderId = "";
let providerOptions = [];
let failedProviderIds = new Set();
let baseAnimeIds = { aniListId: "", malId: "" };
let seasonAnimeIds = { aniListId: "", malId: "" };
let animeIdPromise = Promise.resolve(baseAnimeIds);
let animeLibraryApi = null;
const LOCAL_ANIME_PREFS_KEY = "vivid:anime-watch-preferences:v1";
function readLocalAnimePreferences() {
  try {
    const value = JSON.parse(localStorage.getItem(LOCAL_ANIME_PREFS_KEY) || "{}");
    return { track: value.track === "dub" ? "dub" : "sub", preferredPlayer: String(value.preferredPlayer || "auto"), autoplayNextEpisode: value.autoplayNextEpisode === true };
  } catch { return { track: "sub", preferredPlayer: "auto", autoplayNextEpisode: false }; }
}
function getAnimeLibraryPreferences() {
  try { return animeLibraryApi?.getAnimeLibraryPreferences?.() || readLocalAnimePreferences(); }
  catch { return readLocalAnimePreferences(); }
}
function saveAnimeLibraryPreferences(changes = {}) {
  if (animeLibraryApi?.saveAnimeLibraryPreferences) return animeLibraryApi.saveAnimeLibraryPreferences(changes);
  const next = { ...readLocalAnimePreferences(), ...changes };
  try { localStorage.setItem(LOCAL_ANIME_PREFS_KEY, JSON.stringify(next)); } catch {}
  return next;
}
function markAnimeCompleted(item) {
  if (animeLibraryApi?.markAnimeCompleted) return animeLibraryApi.markAnimeCompleted(item);
  try { upsertLibraryItem("completed", { ...item, isAnime: true, media_type: item.media_type || mediaType, completedAt: Date.now() }); } catch {}
}
let animeTrack = getAnimeLibraryPreferences().track;
let lastHistorySyncAt = 0;
let lastCompletedEpisodeKey = "";
let activeProviderEpisodeNumber = 1;
let latestProviderProgress = null;
let lastProgressSync = 0;
let progressSyncInFlight = false;
let pendingProgressSnapshot = null;

function titleName(details) { return details?.title || details?.name || "Anime title"; }
function titleRoute() { return "anime-premium-title.html?id=" + encodeURIComponent(titleId) + "&type=" + encodeURIComponent(mediaType); }
function watchRoute(season, episode) {
  const query = new URLSearchParams({ id: titleId, type: mediaType });
  if (mediaType === "tv") { query.set("season", String(season)); query.set("episode", String(episode)); }
  return "anime-premium-watch.html?" + query.toString();
}
function setStatus(message) { $("vap-player-status").textContent = message; }
function createLocalPlaybackSessionId() {
  const id = window.crypto?.randomUUID?.() || (Date.now().toString(36) + "-" + Math.random().toString(36).slice(2));
  return "anonymous-" + id;
}
function disposePlayer() {
  if (providerLoadTimer) window.clearTimeout(providerLoadTimer);
  if (playbackExpiryTimer) window.clearTimeout(playbackExpiryTimer);
  providerLoadTimer = null;
  playbackExpiryTimer = null;
  providerRequestId += 1;
  const frame = $("vap-player-frame");
  if (frame) { frame.onload = null; frame.onerror = null; frame.src = "about:blank"; frame.hidden = true; }
}
function showGate(title, message, actionLabel = "Back to Anime", actionHref = "anime.html", retry = false) {
  disposePlayer();
  currentPlaybackSessionId = "";
  activeProviderId = "";
  $("vap-player-gate").hidden = false;
  $("vap-player-gate-title").textContent = title;
  $("vap-player-gate-copy").textContent = message;
  $("vap-player-signin").textContent = actionLabel + " →";
  $("vap-player-signin").href = actionHref;
  $("vap-player-retry").hidden = !retry;
  $("vap-server-next").hidden = true;
}
function updateEpisodeControls() {
  const episode = activeEpisodes[activeEpisodeIndex];
  if (!episode) {
    $("vap-previous-episode").disabled = true;
    $("vap-next-episode").disabled = true;
    return;
  }
  const season = Number(params.get("season") || 1);
  $("vap-current-episode").textContent = mediaType === "movie"
    ? "Feature film"
    : "S" + String(season).padStart(2, "0") + " · E" + String(Number(episode.episode_number || activeEpisodeIndex + 1)).padStart(2, "0") + " — " + (episode.name || "Episode");
  $("vap-previous-episode").disabled = activeEpisodeIndex <= 0;
  $("vap-next-episode").disabled = activeEpisodeIndex >= activeEpisodes.length - 1;
  $("vap-episode-grid").querySelectorAll("[data-vap-episode]").forEach(button => {
    const active = Number(button.dataset.vapEpisode) === activeEpisodeIndex;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}
function renderEpisodes(episodes) {
  activeEpisodes = Array.isArray(episodes) ? episodes : [];
  const grid = $("vap-episode-grid");
  if (!activeEpisodes.length) {
    grid.innerHTML = '<p class="vap-watch-empty">No episode metadata is available for this season.</p>';
    updateEpisodeControls();
    return;
  }
  const requested = Number(params.get("episode") || 1);
  const found = activeEpisodes.findIndex(item => Number(item.episode_number) === requested);
  activeEpisodeIndex = found >= 0 ? found : 0;
  grid.innerHTML = activeEpisodes.map((episode, index) => {
    const number = Number(episode.episode_number || index + 1);
    const name = episode.name || "Episode " + number;
    const runtime = episode.runtime ? Number(episode.runtime) + " min" : "Episode " + number;
    return '<button class="vap-episode-card' + (index === activeEpisodeIndex ? " is-active" : "") + '" type="button" data-vap-episode="' + index + '" aria-pressed="' + (index === activeEpisodeIndex) + '">' +
      '<span class="vap-episode-number">' + String(number).padStart(2, "0") + '</span>' +
      '<span class="vap-episode-copy"><strong>' + escapeHtml(name) + '</strong><small>' + escapeHtml(runtime) + '</small></span>' +
      '<i class="bi bi-play-circle vap-episode-play" aria-hidden="true"></i></button>';
  }).join("");
  grid.querySelectorAll("[data-vap-episode]").forEach(button => {
    button.addEventListener("click", () => void selectEpisode(Number(button.dataset.vapEpisode), true));
  });
  updateEpisodeControls();
}
function renderServerOptions() {
  const list = $("vap-server-list");
  list.innerHTML = providerOptions.map(provider =>
    '<button class="vap-server-option" type="button" data-vap-server="' + provider.id + '"' +
    ' aria-pressed="' + String(provider.id === activeProviderId) + '">' +
    '<span class="vap-server-option-copy"><strong>' + escapeHtml(provider.label) + '</strong><small>Anime stream · ' + escapeHtml(animeTrack.toUpperCase()) + '</small></span>' +
    '<span class="vap-server-option-state">' +
    (provider.id === activeProviderId ? "Selected" : failedProviderIds.has(provider.id) ? "Failed · retry" : "Ready to try") +
    '</span></button>'
  ).join("");
  list.querySelectorAll("[data-vap-server]").forEach(button => button.addEventListener("click", () => activateProvider(button.dataset.vapServer)));
  $("vap-server-count").textContent = providerOptions.length + (providerOptions.length === 1 ? " server option" : " server options");
}
function activateProvider(providerId) {
  const provider = providerOptions.find(item => item.id === providerId && item.available);
  if (!provider || !currentPlaybackSessionId) return false;
  const frame = $("vap-player-frame");
  if (activeProviderId && activeProviderId !== provider.id) void syncPlaybackProgress(true);
  failedProviderIds.delete(provider.id);
  const generation = ++providerRequestId;
  if (providerLoadTimer) window.clearTimeout(providerLoadTimer);
  providerLoadTimer = null;
  activeProviderId = provider.id;
  renderServerOptions();
  $("vap-player-gate").hidden = true;
  frame.hidden = false;
  frame.referrerPolicy = provider.id === "embedwave" ? "no-referrer" : "origin";
  frame.title = titleName(titleDetails) + " · " + provider.label;
  frame.onload = () => {
    if (generation === providerRequestId && activeProviderId === provider.id) {
      setStatus(provider.label + " page opened. Playback is not confirmed yet; switch servers if the episode does not start.");
    }
  };
  frame.onerror = () => {
    if (generation === providerRequestId && activeProviderId === provider.id) fallbackToNextPlaybackServer(provider.label + " could not load.");
  };
  frame.src = provider.url;
  $("vap-server-next").hidden = providerOptions.filter(item => item.available && item.id !== provider.id).length === 0;
  setStatus("Opening " + provider.label + " · " + animeTrack.toUpperCase() + "…");
  providerLoadTimer = window.setTimeout(() => {
    if (generation !== providerRequestId || activeProviderId !== provider.id) return;
    setStatus(provider.label + " has not confirmed playback. The player may still be loading; use the next server if it remains stuck.");
    $("vap-server-next").hidden = providerOptions.filter(item => item.available && item.id !== provider.id).length === 0;
  }, 18000);
  return true;
}
function fallbackToNextPlaybackServer(message) {
  if (!currentPlaybackSessionId) return;
  if (activeProviderId) failedProviderIds.add(activeProviderId);
  const next = providerOptions.find(item => item.available && !failedProviderIds.has(item.id));
  if (!next) {
    activeProviderId = "";
    setStatus(message + " No other available server remains. Choose a failed server above to retry.");
    $("vap-server-next").hidden = true;
    renderServerOptions();
    return;
  }
  setStatus(message + " Trying " + next.label + "…");
  activateProvider(next.id);
}
function updateProviderProgress(position, duration, force = false) {
  const currentTime = Number(position), total = Number(duration);
  if (!Number.isFinite(currentTime) || !Number.isFinite(total) || total <= 0 || currentTime < 0 || currentTime > total + 5) return;
  latestProviderProgress = { currentTime: Math.min(currentTime, total), duration: total };
  const season = mediaType === "tv" ? Math.max(0, Number(params.get("season") || 1)) : null;
  const episode = mediaType === "tv" ? Math.max(1, Number(activeEpisodes[activeEpisodeIndex]?.episode_number || params.get("episode") || 1)) : null;
  const contentId = mediaType === "tv" ? `tv:${titleId}:${season}:${episode}` : `movie:${titleId}`;
  const progressData = { id: titleId, media_type: mediaType, season, episode, title: titleName(titleDetails), progress: Math.min(currentTime, total), duration: total, isAnime: true };
  savePlaybackProgress(contentId, progressData);
  recordAnimeHistory(currentTime, total);
  if (force && currentTime >= total - 5 && lastCompletedEpisodeKey !== contentId) {
    lastCompletedEpisodeKey = contentId;
    completePlaybackProgress(contentId, progressData);
    if (mediaType === "movie") markAnimeCompleted({ id: titleId, media_type: mediaType, title: titleName(titleDetails), poster_path: titleDetails?.poster_path || "", backdrop_path: titleDetails?.backdrop_path || "" });
    else if (getAnimeLibraryPreferences().autoplayNextEpisode && activeEpisodeIndex + 1 < activeEpisodes.length) {
      const nextIndex = activeEpisodeIndex + 1;
      window.setTimeout(() => { if (currentPlaybackSessionId) void selectEpisode(nextIndex, true); }, 1100);
    }
  }
  void syncPlaybackProgress(force);
}
function handleProviderMessage(event) {
  const provider = providerOptions.find(item => item.id === activeProviderId);
  const frame = $("vap-player-frame");
  let expectedOrigin = "";
  try { expectedOrigin = new URL(provider?.url || "").origin; } catch { return; }
  if (!provider || !frame?.contentWindow || event.source !== frame.contentWindow || event.origin !== expectedOrigin) return;
  let data = event.data;
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch { return; }
  }
  if (!data || typeof data !== "object") return;
  if (provider.id === "anilink" && typeof data.type === "string" && data.type.startsWith("anilink-player:")) {
    const type = data.type.slice("anilink-player:".length), payload = data.payload && typeof data.payload === "object" ? data.payload : {};
    if (["ready", "play", "progress"].includes(type)) {
      if (providerLoadTimer) window.clearTimeout(providerLoadTimer);
      providerLoadTimer = null;
      setStatus("Playing with AniLink · " + animeTrack.toUpperCase());
    }
    if (type === "progress") updateProviderProgress(payload.position ?? payload.currentTime, payload.duration);
    if (type === "ended") updateProviderProgress(payload.position ?? payload.duration, payload.duration, true);
    if (type === "error") fallbackToNextPlaybackServer("AniLink reported a playback error.");
    return;
  }
  if (provider.id === "vidrift" && typeof data.type === "string" && data.type.startsWith("vidrift:")) {
    if (data.type === "vidrift:progress") {
      if (providerLoadTimer) window.clearTimeout(providerLoadTimer);
      providerLoadTimer = null;
      updateProviderProgress(data.currentTime, data.duration);
      setStatus("Playing with VidRift · " + animeTrack.toUpperCase());
    } else if (data.type === "vidrift:ended") {
      if (Number.isFinite(Number(data.duration))) updateProviderProgress(data.duration, data.duration, true);
    } else if (data.type === "vidrift:wont-play") {
      fallbackToNextPlaybackServer("VidRift could not find a playable source.");
    }
    return;
  }
  if (provider.id === "anixo") {
    if (["aniembed:ready", "aniembed:play", "aniembed:progress", "aniembed:timeupdate"].includes(data.type)) {
      if (providerLoadTimer) window.clearTimeout(providerLoadTimer);
      providerLoadTimer = null;
      setStatus(data.type === "aniembed:ready"
        ? provider.label + " is ready. Press play in the player."
        : "Playing · " + animeTrack.toUpperCase());
      if (Number.isFinite(Number(data.duration))) updateProviderProgress(data.currentTime ?? data.time, data.duration);
    } else if (data.type === "aniembed:ended") {
      if (Number.isFinite(Number(data.duration))) updateProviderProgress(data.duration, data.duration, true);
    } else if (data.type === "aniembed:error") {
      fallbackToNextPlaybackServer("AniXo reported a playback error.");
    }
    return;
  }
  if (["megaplay", "megaplay-legacy", "megavid", "megaflix"].includes(provider.id)) {
    let message = data;
    if (typeof message === "string") {
      try { message = JSON.parse(message); } catch { return; }
    }
    if (message.type === "watching-log") {
      updateProviderProgress(message.currentTime, message.duration);
      if (providerLoadTimer) window.clearTimeout(providerLoadTimer);
      providerLoadTimer = null;
      setStatus("Playing with " + provider.label + " · " + animeTrack.toUpperCase());
      return;
    }
    const eventName = String(message.event || message.type || "").toLowerCase();
    const channel = String(message.channel || "").toLowerCase();
    if (["time", "timeupdate", "progress"].includes(eventName) && (!channel || ["megacloud", "megaplay"].includes(channel))) {
      if (providerLoadTimer) window.clearTimeout(providerLoadTimer);
      providerLoadTimer = null;
      updateProviderProgress(message.currentTime ?? message.time ?? message.position, message.duration ?? message.total);
      setStatus("Playing with " + provider.label + " · " + animeTrack.toUpperCase());
    } else if (["complete", "ended"].includes(eventName)) {
      const total = Number(message.duration ?? message.total);
      if (Number.isFinite(total) && total > 0) updateProviderProgress(total, total, true);
    } else if (["error", "failed"].includes(eventName)) {
      fallbackToNextPlaybackServer(provider.label + " reported a playback error.");
    }
    return;
  }
  if (["vidapi", "vidsrc", "vidlink", "vidplus"].includes(provider.id)) {
    const payload = data;
    const eventData = payload.data && typeof payload.data === "object" ? payload.data : payload;
    const status = String(eventData.player_status || eventData.status || eventData.event || "").toLowerCase();
    const error = String(eventData.error || eventData.error_code || eventData.code || eventData.message || "").toLowerCase();
    const numericCode = Number(eventData.status_code ?? eventData.http_status ?? eventData.httpStatus ?? eventData.statusCode);
    const failed = (Number.isFinite(numericCode) && numericCode >= 400) ||
      /(^|\\D)(404|403|500|502|503)(\\D|$)/.test(error) ||
      /(error|failed|failure|not.?found|unavailable|offline|load.?failed|source.?failed)/.test(status + " " + error);
    if (failed) {
      fallbackToNextPlaybackServer(provider.label + " reported a playback error.");
      return;
    }
    const eventName = String(eventData.event || eventData.player_status || "").toLowerCase();
    const info = eventData.player_info && typeof eventData.player_info === "object" ? eventData.player_info : {};
    const eventMediaType = String(eventData.mediaType || info.mediaType || "").toLowerCase();
    if (eventMediaType && ![mediaType, "anime"].includes(eventMediaType)) return;
    const eventTmdbId = String(eventData.tmdbId || eventData.tmdb || info.tmdb || "").trim();
    if (eventTmdbId && eventTmdbId !== titleId) return;
    if (mediaType === "tv") {
      if (provider.kind === "tmdb") {
        if (eventData.season != null && Number(eventData.season) !== Number(params.get("season") || 1)) return;
        if (eventData.episode != null && Number(eventData.episode) !== Number(activeEpisodes[activeEpisodeIndex]?.episode_number || 1)) return;
      } else if (eventData.episode != null &&
        ![Number(activeEpisodes[activeEpisodeIndex]?.episode_number || 1), activeProviderEpisodeNumber].includes(Number(eventData.episode))) return;
    }
    const progress = Number(eventData.currentTime ?? eventData.player_progress ?? eventData.time) || 0;
    const duration = Number(eventData.duration ?? eventData.player_duration ?? eventData.total) || 0;
    const healthy = payload.type === "PLAYER_EVENT" ||
      /^(play|playing|pause|paused|timeupdate|progress|seeked|ended|completed|loadedmetadata|canplay|ready|started)$/.test(status) ||
      progress > 0;
    if (!healthy) return;
    if (providerLoadTimer) window.clearTimeout(providerLoadTimer);
    providerLoadTimer = null;
    const confirmedPlaying = /^(play|playing|timeupdate|progress|seeked|started)$/.test(eventName) || progress > 0;
    setStatus(confirmedPlaying
      ? "Playing · " + animeTrack.toUpperCase()
      : provider.label + " is ready. Press play in the player.");
    if (progress > 0 && duration > 0) updateProviderProgress(progress, duration);
    if (/^(ended|completed)$/.test(eventName) && duration > 0) updateProviderProgress(duration, duration, true);
  }
}
async function requestPlayback(episode) {
  const requestId = ++playbackRequestId;
  showGate("Preparing your episode", "Finding an available anime streaming server. No account or subscription is required.", "Back to title", titleRoute(), true);
  $("vap-player-signin").hidden = true;
  setStatus("Preparing free anime playback…");
  try {
    if (mediaType === "tv") await animeIdPromise;
    if (requestId !== playbackRequestId) return;
    // Anime playback is public. Account authentication is only used for optional
    // cross-device preferences and progress sync, never as a playback gate.
    currentPlaybackSessionId = createLocalPlaybackSessionId();
    failedProviderIds = new Set();
    latestProviderProgress = null;
    const episodeNumber = Number(episode.episode_number || 1), seasonNumber = Number(params.get("season") || 1);
    const offset = seasonNumber > 1 && seasonAnimeIds.aniListId === baseAnimeIds.aniListId && seasonAnimeIds.malId === baseAnimeIds.malId
      ? (titleDetails.seasons || []).filter(item => Number(item.season_number) > 0 && Number(item.season_number) < seasonNumber).reduce((sum, item) => sum + Number(item.episode_count || 0), 0)
      : 0;
    activeProviderEpisodeNumber = episodeNumber + offset;
    providerOptions = resolveAnimePremiumProviderOptions({
      mediaType, tmdbId: titleId, aniListId: seasonAnimeIds.aniListId, malId: seasonAnimeIds.malId,
      season: seasonNumber, episode: activeProviderEpisodeNumber, track: animeTrack
    }).filter(item => item.available).map((item, index) => ({ ...item, label: "Server " + (index + 1) }));
    renderServerOptions();
    const preferredPlayer = getAnimeLibraryPreferences().preferredPlayer;
    const first = providerOptions.find(item => item.available && preferredPlayer !== "auto" && item.id === preferredPlayer)
      || providerOptions.find(item => item.available);
    if (!first) {
      showGate("No compatible server found", "Vivid could not find a compatible server for this episode. Try another episode or come back later.", "Back to title", titleRoute(), true);
      setStatus("No compatible anime server is currently available.");
      return;
    }
    if (playbackExpiryTimer) window.clearTimeout(playbackExpiryTimer);
    playbackExpiryTimer = window.setTimeout(() => {
      void syncPlaybackProgress(true);
      showGate("Playback session refreshed", "Select the episode again to reconnect to an available server.", "Back to title", titleRoute(), true);
      setStatus("Please select the episode again.");
    }, 2 * 60 * 60 * 1000);
    activateProvider(first.id);
  } catch (error) {
    if (requestId !== playbackRequestId) return;
    showGate("Playback could not start", error?.message || "Vivid could not open this anime episode. Please try another server.", "Try again", titleRoute(), true);
    $("vap-player-signin").hidden = true;
    setStatus("Anime playback could not be opened.");
  }
}
function recordAnimeHistory(progress, duration) {
  if (!titleDetails || !Number.isFinite(Number(progress)) || Number(progress) <= 0) return;
  const library = getLocalLibrary();
  const existing = (library.history || []).find(item => item.isAnime === true && item.media_type === mediaType && String(item.id) === titleId);
  const now = Date.now();
  const completion = duration > 0 ? Math.min(100, Number(progress) / Number(duration) * 100) : Number(existing?.completion) || 0;
  const item = {
    id: titleId, media_type: mediaType, title: titleName(titleDetails),
    year: String(titleDetails.release_date || titleDetails.first_air_date || "").slice(0, 4),
    poster_path: titleDetails.poster_path || "", backdrop_path: titleDetails.backdrop_path || "",
    isAnime: true, startedAt: Number(existing?.startedAt) || now, lastWatchedAt: now,
    watchedSeconds: Math.max(Number(existing?.watchedSeconds) || 0, Number(progress)),
    completion: Math.max(Number(existing?.completion) || 0, completion), updatedAt: now
  };
  if (!existing || now - lastHistorySyncAt >= 30000) {
    lastHistorySyncAt = now;
    upsertLibraryItem("history", item);
  }
}
async function syncPlaybackProgress() {
  // Playback is anonymous and public. Episode progress is kept in the local
  // Vivid library; no authenticated playback session is required or created.
  return false;
}
async function selectEpisode(index, request = false) {
  if (!activeEpisodes[index]) return;
  if (currentPlaybackSessionId) void syncPlaybackProgress(true);
  activeEpisodeIndex = index;
  failedProviderIds = new Set();
  activeProviderId = "";
  const episode = activeEpisodes[index];
  const season = Number(params.get("season") || 1);
  history.replaceState({}, "", watchRoute(season, episode.episode_number || index + 1));
  updateEpisodeControls();
  showGate("Episode selected", "Choose an episode to request Anime playback from Vivid's anime servers.");
  setStatus("Selected " + (episode.name || "episode " + (episode.episode_number || index + 1)) + ".");
  if (request) await requestPlayback(episode);
}
async function loadSeason(seasonNumber) {
  const request = ++seasonRequest;
  if (currentPlaybackSessionId) void syncPlaybackProgress(true);
  playbackRequestId += 1;
  showGate("Loading season", "Choose an episode after the season list has loaded.");
  const season = Number(seasonNumber || 1);
  params.set("season", String(season));
  const episodeParam = Number(params.get("episode") || 1);
  history.replaceState({}, "", watchRoute(season, episodeParam));
  $("vap-episode-grid").innerHTML = '<p class="vap-watch-loading">Loading episodes…</p>';
  try {
    const result = await tmdbApi.tvSeason(titleId, season);
    if (request !== seasonRequest) return;
    seasonDetails = result;
    if (season > 1) {
      const seasonLabel = result.name && !/^season\s+\d+$/i.test(result.name) ? result.name : "season " + season;
      const [baseIds, resolvedSeasonIds] = await Promise.all([
        animeIdPromise,
        resolveAnimeIds(titleName(titleDetails) + " " + seasonLabel).catch(() => ({ aniListId: "", malId: "" }))
      ]);
      baseAnimeIds = baseIds || baseAnimeIds;
      if (request !== seasonRequest) return;
      seasonAnimeIds = { aniListId: resolvedSeasonIds.aniListId || baseAnimeIds.aniListId, malId: resolvedSeasonIds.malId || baseAnimeIds.malId };
    } else seasonAnimeIds = { ...baseAnimeIds };
    renderEpisodes(result.episodes || []);
    const current = activeEpisodes[activeEpisodeIndex];
    if (current) { updateEpisodeControls(); setStatus("Choose an episode to start playback."); }
  } catch (error) {
    if (request !== seasonRequest) return;
    $("vap-episode-grid").innerHTML = '<p class="vap-watch-empty">Episode details could not be loaded. Please try another season.</p>';
    setStatus("Could not load season " + season + ".");
  }
}
function bindSeasonPicker(details) {
  const seasons = (details.seasons || []).filter(season => Number(season.season_number) > 0);
  if (!seasons.length) { $("vap-season-picker-wrap").hidden = true; return; }
  const select = $("vap-season-picker");
  select.innerHTML = seasons.map(season => '<option value="' + Number(season.season_number) + '">' + escapeHtml(season.name || "Season " + season.season_number) + '</option>').join("");
  const requested = Number(params.get("season") || 1);
  const selected = seasons.some(season => Number(season.season_number) === requested) ? requested : Number(seasons[0].season_number);
  select.value = String(selected);
  params.set("season", String(selected));
  select.addEventListener("change", () => { params.set("episode", "1"); void loadSeason(select.value); });
  return selected;
}
async function loadWatchPage() {
  if (!titleId) throw new Error("This watch link is invalid. Return to the Anime catalogue and choose a title.");
  const getDetails = mediaType === "movie" ? tmdbApi.movieDetails : tmdbApi.tvDetails;
  titleDetails = await getDetails(titleId);
  if (!titleDetails?.id) throw new Error("This anime title could not be found.");
  if (!await isTitleAllowed({ ...titleDetails, id: titleId, media_type: mediaType })) { renderParentalBlock(document.getElementById("vap-watch-content"), titleName(titleDetails)); return; }
  if (!isAnimeMetadata(titleDetails)) throw new Error("This title is not listed as Japanese animation in the Vivid Anime catalogue.");
  animeIdPromise = resolveAnimeIds(titleName(titleDetails)).then(ids => {
    baseAnimeIds = ids || { aniListId: "", malId: "" };
    if (mediaType === "tv" && Number(params.get("season") || 1) === 1) seasonAnimeIds = { ...baseAnimeIds };
    return baseAnimeIds;
  }).catch(() => baseAnimeIds);
  seasonAnimeIds = { ...baseAnimeIds };
  const name = titleName(titleDetails);
  document.title = "Watch " + name + " · VIVID ANIME";
  $("vap-watch-title").textContent = name;
  $("vap-watch-subtitle").textContent = mediaType === "movie" ? "Anime film · " + (titleDetails.release_date || "").slice(0, 4) : "Anime series · " + (titleDetails.first_air_date || "").slice(0, 4);
  $("vap-watch-title-link").href = titleRoute();
  if (titleDetails.backdrop_path) {
    const image = getImageUrl(titleDetails.backdrop_path, "w1280");
    $("vap-player-stage").style.backgroundImage = 'linear-gradient(0deg,rgba(8,7,13,.72),rgba(8,7,13,.72)),url("' + image.replace(/["\\]/g, "") + '")';
    $("vap-player-stage").style.backgroundSize = "cover";
    $("vap-player-stage").style.backgroundPosition = "center";
  }
  if (mediaType === "movie") {
    $("vap-season-picker-wrap").hidden = true;
    $("vap-audio-track").hidden = true;
    renderEpisodes([{ episode_number: 1, name: "Feature film", runtime: titleDetails.runtime }]);
  } else {
    const selected = bindSeasonPicker(titleDetails) || 1;
    await loadSeason(selected);
  }
  setStatus("Select an episode to choose a streaming server.");
}
function bindControls() {
  $("vap-previous-episode").addEventListener("click", () => { if (activeEpisodeIndex > 0) void selectEpisode(activeEpisodeIndex - 1, true); });
  $("vap-next-episode").addEventListener("click", () => { if (activeEpisodeIndex < activeEpisodes.length - 1) void selectEpisode(activeEpisodeIndex + 1, true); });
  $("vap-player-retry").addEventListener("click", () => {
    const episode = activeEpisodes[activeEpisodeIndex];
    if (episode) void requestPlayback(episode);
  });
  $("vap-server-next").addEventListener("click", () => fallbackToNextPlaybackServer("Switching from " + (activeProviderId || "the current server") + "."));
  $("vap-audio-track").addEventListener("click", event => {
    const button = event.target.closest("[data-vap-track]");
    if (!button) return;
    const nextTrack = button.dataset.vapTrack === "dub" ? "dub" : "sub";
    if (nextTrack === animeTrack) return;
    animeTrack = saveAnimeLibraryPreferences({ track: nextTrack }).track;
    $("vap-audio-track").querySelectorAll("[data-vap-track]").forEach(item => item.setAttribute("aria-pressed", String(item.dataset.vapTrack === animeTrack)));
    const episode = activeEpisodes[activeEpisodeIndex];
    if (currentPlaybackSessionId && episode) {
      void syncPlaybackProgress(true);
      currentPlaybackSessionId = "";
      void requestPlayback(episode);
    }
  });
  window.addEventListener("message", handleProviderMessage);
}
async function bindAuth() {
  // Firebase is an optional enhancement, not a dependency for free playback.
  try {
    const [{ auth }, authSdk] = await Promise.all([
      import("./firebase.js"),
      import("https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js")
    ]);
    authSdk.onAuthStateChanged(auth, user => {
      const nextUser = user && !user.isAnonymous ? user : null;
      if (currentUser?.uid && currentUser.uid !== nextUser?.uid) {
        void syncPlaybackProgress(true);
        latestProviderProgress = null;
      }
      currentUser = nextUser;
      if (!currentUser) {
        setStatus("Free anime playback is ready. Choose an episode to watch.");
        return;
      }
      void import("./anime-library.js").then(module => {
        animeLibraryApi = module;
        return module.syncAnimePreferencesForUser(currentUser);
      }).then(preferences => {
        if (currentUser?.uid !== user?.uid) return;
        animeTrack = preferences.track;
        $("vap-audio-track")?.querySelectorAll("[data-vap-track]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.vapTrack === animeTrack)));
      }).catch(error => console.warn("Vivid Anime preferences could not sync:", error));
      setStatus("Free anime playback is ready. Choose an episode to watch.");
    }, error => {
      console.warn("Optional Vivid Anime account sync is unavailable:", error);
      currentUser = null;
      setStatus("Free anime playback is ready. Choose an episode to watch.");
    });
  } catch (error) {
    console.warn("Optional Vivid Anime account services are unavailable:", error);
    currentUser = null;
    setStatus("Free anime playback is ready. Choose an episode to watch.");
  }
}
function renderError(error) {
  $("vap-watch-content").innerHTML = '<section class="vap-title-error"><span class="vap-eyebrow">VIVID ANIME</span><h1>We couldn’t open this episode.</h1><p>' + escapeHtml(error?.message || "Please return to the Anime catalogue and choose a title.") + '</p><a class="vap-primary" href="anime.html">Back to discovery <span aria-hidden="true">→</span></a></section>';
}
window.addEventListener("pagehide", () => {
  if (currentPlaybackSessionId) void syncPlaybackProgress(true);
  playbackRequestId += 1;
  disposePlayer();
});
bindControls();
bindAuth();
loadWatchPage().catch(renderError);


// A profile switch invalidates the current anime playback context.
if (typeof window !== "undefined") {
  window.addEventListener("vivid:profile-changed", () => {
    try { window.location.replace("home.html"); } catch {}
  });
}
