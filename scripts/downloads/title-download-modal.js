import { tmdbApi } from "../tmdb.js";
import { getActiveProfileId, initializeProfileFoundation } from "../profiles.js";
import { isTitleAllowed } from "../parental-controls.js";
import { buildTitleDownloadQuery, rankTitleDownloadResults } from "./title-download-discovery.js";
import { matchesSelectedRelease } from "./release-matcher.js";

let activeModal = null;
let ownerPromise = null;
let ownerPromiseGeneration = -1;
let ownerGeneration = 0;
let ownerSwitchQueue = Promise.resolve();
let episodeRequest = 0;
let profileListenerAttached = false;
let authListenerAttached = false;
let authStateInitialized = false;
const isNativeAndroidDownloads = () => Boolean(window.VividNativeDownloads && /VividCinemaAndroid/i.test(navigator.userAgent));

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
}
function invalidateDesktopOwner() {
  ownerGeneration += 1;
  ownerPromise = null;
  ownerPromiseGeneration = -1;
}
function prepareDesktopOwner() {
  const generation = ownerGeneration;
  if (ownerPromise && ownerPromiseGeneration === generation) return ownerPromise;
  ownerPromiseGeneration = generation;
  const task = ownerSwitchQueue.catch(() => {}).then(async () => {
    if (!window.vividDownloads?.available) throw new Error("Title downloads are available in Vivid Cinema for Windows.");
    const [{ auth }] = await Promise.all([import("../firebase.js")]);
    if (typeof auth.authStateReady === "function") await auth.authStateReady();
    const user = auth.currentUser;
    let owner = "guest";
    if (user?.uid) {
      try { await initializeProfileFoundation(user); }
      catch (error) { console.warn("Vivid profile initialization will be retried by the offline library:", error); }
      const profileId = getActiveProfileId(user.uid);
      owner = String(user.uid) + "::" + String(profileId);
    }
    // A profile/account change can occur while auth or profile setup is pending.
    // Never let an obsolete request switch the engine back to an earlier owner.
    if (generation !== ownerGeneration) return null;
    await window.vividDownloads.setOwner(owner);
    if (generation !== ownerGeneration) return null;
    return owner;
  });
  const promise = task.catch(error => {
    if (ownerPromiseGeneration === generation) {
      ownerPromise = null;
      ownerPromiseGeneration = -1;
    }
    throw error;
  });
  ownerPromise = promise;
  ownerSwitchQueue = promise.catch(() => {});
  return promise;
}
async function ensureDesktopOwner() {
  while (true) {
    const generation = ownerGeneration;
    const owner = await prepareDesktopOwner();
    if (generation === ownerGeneration && owner) return owner;
  }
}
function closeModal() {
  episodeRequest += 1;
  if (!activeModal) return;
  const modal = activeModal;
  activeModal = null;
  document.removeEventListener("keydown", modal.onKeydown);
  document.body.classList.remove("vivid-modal-open");
  modal.remove();
  modal.returnFocus?.focus?.();
}
function renderResults(results, request, status, container) {
  const { ranked, shortlist, hiddenCount, largeCount } = rankTitleDownloadResults(results);
  if (!ranked.length) {
    status.dataset.state = "empty";
    status.textContent = "No matching releases were returned. Try again later or choose another episode.";
    container.innerHTML = "";
    container._vividResults = [];
    container._vividRequest = null;
    return;
  }
  status.dataset.state = "ready";
  status.textContent = ranked.length + " matching release" + (ranked.length === 1 ? "" : "s") + " found. Stronger available sources appear first.";
  container._vividResults = ranked;
  container._vividRequest = request;
  container._vividExpanded = false;
  const paint = () => {
    const visible = container._vividExpanded ? ranked : shortlist;
    container.innerHTML = '<div class="vivid-download-results-head"><strong>Available versions</strong><span>' +
      (container._vividExpanded ? "All matching releases" : "Best matches · " + visible.length + " shown") + '</span></div>' +
      visible.map(item => {
        const large = item.sizeBytes > 15 * 1024 ** 3;
        const seeds = Math.max(0, Number(item.seeds) || 0);
        const peers = Math.max(0, Number(item.peers) || 0);
        const swarmLabel = seeds || peers
          ? seeds + " seeders · " + peers + " leechers reported"
          : "No swarm activity reported";
        const swarmClass = seeds || peers ? "vivid-download-chip--swarm" : "vivid-download-chip--swarm-empty";
        const codecLabel = item.codec && item.codec !== "Unknown"
          ? '<span class="vivid-download-chip vivid-download-chip--codec">' + escapeHtml(item.codec) + (item.codec === "H.264 / AVC" ? ' · Recommended' : '') + '</span>'
          : '<span class="vivid-download-chip vivid-download-chip--codec">Codec not confirmed</span>';
        const codecWarning = item.codec === "HEVC / H.265" || item.codec === "AV1"
          ? '<p class="vivid-download-codec-warning">May not play on every Android device. H.264 / AVC is the safer choice.</p>'
          : '';
        return '<article class="vivid-download-release"><div class="vivid-download-release-copy"><strong>' + escapeHtml(item.title) + '</strong><div class="vivid-download-release-meta"><span class="vivid-download-chip vivid-download-chip--quality">' + escapeHtml(item.quality) + '</span>' + codecLabel + '<span class="vivid-download-chip vivid-download-chip--size">' + escapeHtml(item.sizeLabel || item.size || "Size unknown") + '</span><span class="vivid-download-chip ' + swarmClass + '">' + escapeHtml(swarmLabel) + '</span>' +
          (large ? '<span class="vivid-download-chip vivid-download-chip--large">Large file</span>' : '') +
          '</div>' + codecWarning + '</div><button class="vivid-download-release-action" type="button" data-release-index="' + ranked.indexOf(item) + '" aria-label="Download ' + escapeHtml(item.quality) + ' release"><i class="bi bi-download" aria-hidden="true"></i></button></article>';
      }).join("") +
      (hiddenCount ? '<button class="vivid-download-show-more" type="button" data-show-all>' + (container._vividExpanded ? "Show fewer releases" : "Show all " + ranked.length + " releases") + '</button>' : '') +
      (!container._vividExpanded && largeCount ? '<p class="vivid-download-large-note">' + largeCount + ' large file option' + (largeCount === 1 ? '' : 's') + ' included. Check the size before downloading.</p>' : '');
  };
  container._vividPaint = paint;
  paint();
}
async function loadEpisodes(media, season, select, status) {
  const request = ++episodeRequest;
  select.innerHTML = '<option value="">Loading episodes…</option>';
  select.disabled = true;
  try {
    const details = await tmdbApi.tvSeason(media.id, season);
    if (request !== episodeRequest || !activeModal) return;
    const episodes = Array.isArray(details?.episodes) ? details.episodes : [];
    select.innerHTML = '<option value="">Choose an episode</option>' + episodes.map(item =>
      '<option value="' + Number(item.episode_number) + '">' + Number(item.episode_number) + ' · ' + escapeHtml(item.name || "Episode " + item.episode_number) + '</option>'
    ).join("");
    select.disabled = false;
    status.textContent = episodes.length ? "Choose an episode to find exact matching releases." : "No episode information is available for this season.";
  } catch (error) {
    if (request !== episodeRequest || !activeModal) return;
    select.innerHTML = '<option value="">Episodes unavailable</option>';
    status.textContent = error?.message || "Could not load this season's episodes.";
  }
}
function attachProfileChangeListener() {
  if (profileListenerAttached) return;
  profileListenerAttached = true;
  window.addEventListener("vivid:profile-changed", () => {
    invalidateDesktopOwner();
    if (activeModal) closeModal();
  });
}
async function attachAuthStateListener() {
  if (authListenerAttached) return;
  const [{ auth }, { onAuthStateChanged }] = await Promise.all([
    import("../firebase.js"),
    import("https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js")
  ]);
  authListenerAttached = true;
  onAuthStateChanged(auth, () => {
    if (!authStateInitialized) {
      authStateInitialized = true;
      return;
    }
    invalidateDesktopOwner();
    if (activeModal) closeModal();
  });
}

export async function openTitleDownloadModal({ media, details, returnFocus = document.activeElement } = {}) {
  if (!media || !["movie", "tv"].includes(media.media_type)) return;
  const nativeAndroid = isNativeAndroidDownloads();
  if (!nativeAndroid && !window.vividDownloads?.available) {
    window.alert("Downloads are currently available only in the Vivid Cinema app.");
    return;
  }
  if (!await isTitleAllowed(media)) {
    window.alert("This title is restricted by the active profile.");
    return;
  }
  attachProfileChangeListener();
  if (!nativeAndroid) {
    try {
      await attachAuthStateListener();
      await ensureDesktopOwner();
    }
    catch (error) { window.alert(error?.message || "Vivid could not prepare your profile-specific download library."); return; }
  }
  closeModal();
  const seasons = (Array.isArray(details?.seasons) ? details.seasons : [])
    .filter(item => Number.isInteger(Number(item.season_number)) && Number(item.episode_count) > 0);
  const firstSeason = seasons.find(item => Number(item.season_number) > 0) || seasons[0];
  const modal = document.createElement("div");
  modal.className = "vivid-title-download-modal";
  modal.innerHTML = '<section class="vivid-title-download-dialog" role="dialog" aria-modal="true" aria-labelledby="vivid-download-heading" tabindex="-1">' +
    '<header class="vivid-download-hero"><button class="vivid-download-close" type="button" data-close aria-label="Close download search"><i class="bi bi-x-lg"></i></button><div class="vivid-download-hero-copy"><span class="vivid-title-kicker">VIVID DOWNLOADS</span><h2 id="vivid-download-heading">' + escapeHtml(media.title) + '</h2><p>Find a verified title match and choose your available quality.</p></div></header>' +
    '<div class="vivid-download-body"><p class="vivid-download-intro">Search for a version that suits you. Your saved downloads are in My Downloads.</p>' +
    '<div class="vivid-title-download-controls"' + (media.media_type === "tv" ? "" : ' hidden') + '><label>Season<select data-season>' + seasons.map(item => '<option value="' + Number(item.season_number) + '"' + (item === firstSeason ? " selected" : "") + '>Season ' + Number(item.season_number) + '</option>').join("") + '</select></label><label>Episode<select data-episode><option value="">Choose an episode</option></select></label></div>' +
    '<div class="vivid-title-download-actions"><button class="vivid-download-search-button" type="button" data-search><i class="bi bi-search"></i> Find available versions</button></div>' +
    '<p class="vivid-title-download-status" role="status" aria-live="polite" data-status>Preparing your download search…</p><div class="vivid-title-download-results" data-results></div>' +
    '<p class="vivid-title-download-note">Results are checked against the selected movie or episode. Available versions and quality may vary.</p></div></section>';
  document.body.appendChild(modal);
  document.body.classList.add("vivid-modal-open");
  activeModal = modal;
  modal.returnFocus = returnFocus;
  const status = modal.querySelector("[data-status]");
  const resultsNode = modal.querySelector("[data-results]");
  const seasonSelect = modal.querySelector("[data-season]");
  const episodeSelect = modal.querySelector("[data-episode]");
  const searchButton = modal.querySelector("[data-search]");
  const onKeydown = event => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeModal();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...modal.querySelectorAll('button:not([disabled]), select:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      .filter(element => !element.hidden && element.getAttribute("aria-hidden") !== "true");
    if (!focusable.length) {
      event.preventDefault();
      modal.querySelector('[role="dialog"]')?.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  modal.onKeydown = onKeydown;
  modal.addEventListener("click", event => {
    if (event.target === modal || event.target.closest("[data-close]")) closeModal();
  });
  document.addEventListener("keydown", onKeydown);
  if (media.media_type === "tv") {
    if (!firstSeason) {
      status.textContent = "Season information is not available for this series yet.";
      searchButton.disabled = true;
    } else {
      void loadEpisodes(media, Number(firstSeason.season_number), episodeSelect, status);
      seasonSelect.addEventListener("change", () => {
        resultsNode.innerHTML = "";
        void loadEpisodes(media, Number(seasonSelect.value), episodeSelect, status);
      });
    }
  }
  searchButton.addEventListener("click", async () => {
    const seasonValue = media.media_type === "tv" ? seasonSelect.value : "";
    const episodeValue = media.media_type === "tv" ? episodeSelect.value : "";
    const season = media.media_type === "tv" ? Number(seasonValue) : null;
    const episode = media.media_type === "tv" ? Number(episodeValue) : null;
    if (media.media_type === "tv" && (!seasonValue || !episodeValue || !Number.isInteger(season) || !Number.isInteger(episode) || episode < 0)) {
      status.textContent = "Choose a season and episode first.";
      return;
    }
    const actionGeneration = ownerGeneration;
    const request = { media, mode: media.media_type === "tv" ? "episode" : "title", season, episode };
    searchButton.disabled = true;
    if (seasonSelect) seasonSelect.disabled = true;
    if (episodeSelect) episodeSelect.disabled = true;
    status.dataset.state = "loading";
    status.textContent = "Searching available versions…";
    resultsNode.innerHTML = "";
    try {
      if (!nativeAndroid) {
        await ensureDesktopOwner();
        if (!activeModal || actionGeneration !== ownerGeneration) throw new Error("Your Vivid profile changed. Reopen the title download search.");
      }
      if (!await isTitleAllowed(media)) throw new Error("This title is restricted by the active profile.");
      const query = buildTitleDownloadQuery(request);
      let rows;
      if (nativeAndroid) {
        // Resolve the IMDb identity before source discovery. Torrentio and
        // EZTV are IMDb-keyed; omitting this ID silently removes two of the
        // strongest episode/movie discovery sources from Android searches.
        let imdbId = String(
          details?.external_ids?.imdb_id ||
          details?.imdb_id ||
          media?.external_ids?.imdb_id ||
          media?.imdb_id ||
          ""
        ).trim();
        if (!/^tt\d{7,10}$/i.test(imdbId)) {
          try {
            const identity = media.media_type === "movie"
              ? await tmdbApi.movieDetails(media.id)
              : await tmdbApi.tvDetails(media.id);
            imdbId = String(identity?.external_ids?.imdb_id || identity?.imdb_id || "").trim();
          } catch (identityError) {
            console.warn("Vivid could not resolve the IMDb identity; continuing with title-only sources.", identityError);
          }
        }
        const response = await fetch("/api/downloads/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            title: media.title, originalTitle: media.original_title || media.originalTitle || "",
            imdbId, year: media.year || String(media.release_date || media.first_air_date || "").slice(0, 4),
            mediaType: media.media_type, mode: request.mode, season, episode,
            isAnime: media.isAnime === true
          })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error || "Download source search failed.");
        rows = data?.releases || [];
      } else {
        rows = await window.vividDownloads.search(query);
      }
      const searchMedia = media.media_type === "tv" ? { ...media, season, episode } : media;
      const matches = (Array.isArray(rows) ? rows : []).filter(item => matchesSelectedRelease(searchMedia, item));
      renderResults(matches, request, status, resultsNode);
    } catch (error) {
      status.dataset.state = "error";
      status.textContent = error?.message || "Search failed. Check your connection and try again.";
    } finally {
      searchButton.disabled = false;
      if (seasonSelect) seasonSelect.disabled = false;
      if (episodeSelect) episodeSelect.disabled = false;
    }
  });
  resultsNode.addEventListener("click", async event => {
    const showAll = event.target.closest("[data-show-all]");
    if (showAll) {
      resultsNode._vividExpanded = !resultsNode._vividExpanded;
      resultsNode._vividPaint?.();
      return;
    }
    const button = event.target.closest("[data-release-index]");
    if (!button) return;
    const result = resultsNode._vividResults?.[Number(button.dataset.releaseIndex)];
    const request = resultsNode._vividRequest;
    if (!result || !request) return;
    const actionGeneration = ownerGeneration;
    button.disabled = true;
    button.innerHTML = '<i class="bi bi-arrow-repeat"></i>';
    try {
      if (!nativeAndroid) {
        await ensureDesktopOwner();
        if (!activeModal || actionGeneration !== ownerGeneration) throw new Error("Your Vivid profile changed. Reopen the title download search.");
      }
      if (!await isTitleAllowed(media)) throw new Error("This title is restricted by the active profile.");
      if (!activeModal || actionGeneration !== ownerGeneration) throw new Error("Your Vivid profile changed. Reopen the title download search.");
      const downloadMedia = media.media_type === "tv"
        ? { ...media, season: request.season, episode: request.episode }
        : media;
      if (nativeAndroid) {
        const posterUrl = media.poster_path ? "https://image.tmdb.org/t/p/w500" + media.poster_path : "";
        const episodeLabel = request.season == null ? "" : "S" + String(request.season).padStart(2, "0") + "E" + String(request.episode).padStart(2, "0");
        const payload = {
          title: { id: Number(media.id), mediaType: media.media_type, title: media.title,
            overview: media.overview || "", posterUrl, releaseDate: media.release_date || media.first_air_date || media.year || "",
            year: media.year || String(media.release_date || media.first_air_date || "").slice(0, 4), voteAverage: Number(media.vote_average || 0) },
          quality: result.quality || "Unspecified", sourceName: result.provider || "Vivid source", episodeLabel
        };
        let started;
        if (result.sourceType === "torrent" && result.magnet) {
          started = JSON.parse(window.VividNativeDownloads.startTorrentDownload(JSON.stringify({ ...payload, magnet: result.magnet, fileIdx: result.fileIdx, webSeeds: result.webSeeds || [] })));
        } else if (result.sourceType === "direct" && result.downloadUrl) {
          started = JSON.parse(window.VividNativeDownloads.startDownload(JSON.stringify({ ...payload, url: result.downloadUrl, sourceName: result.provider || "Verified direct source" })));
        } else {
          throw new Error("This release has no supported native download transport.");
        }
        if (!started?.ok) throw new Error(started?.error || "The native download could not be queued.");
      } else {
        await window.vividDownloads.start(result, downloadMedia);
      }
      status.dataset.state = "ready";
      status.textContent = "Download added to your profile's offline library.";
      button.innerHTML = '<i class="bi bi-check2"></i>';
      button.disabled = true;
    } catch (error) {
      status.dataset.state = "error";
      status.textContent = error?.message || "Could not start this download. Search again and choose another release.";
      button.disabled = false;
      button.innerHTML = '<i class="bi bi-download"></i>';
    }
  });
  modal.querySelector(".vivid-download-close")?.focus();
}
