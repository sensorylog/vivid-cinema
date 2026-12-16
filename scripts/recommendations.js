import { tmdbApi } from "./tmdb.js";
import { getLocalLibrary } from "./library.js";
import { normalizeResults } from "./media.js";
import { getTasteProfile, getNotForMeKeys, getFeedbackState, getTasteStrength, getRecommendationMemory, recordBehavior } from "./intelligence.js";
import { seedLegacyOwnerProfileSnapshot, switchLocalOwner } from "./local-owner.js";
import { getActiveProfileId, initializeProfileFoundation } from "./profiles.js";
import { buildPlotKeywordQueries, extractPlotClues, getPlotConceptPhrases, scorePlotCandidate, scorePlotCandidates } from "./plot-search.js";
import { scoreMoodFit } from "./discovery-engine.js";

const PROGRESS_KEY = "vivid:progress:v1";
const FOR_YOU_CACHE_KEY = "vivid:for-you:v1";
const FOR_YOU_CACHE_TTL = 30 * 60 * 1000;
const TONIGHT_SESSION_KEY = "vivid:tonight:v1";
const PROGRESS_SYNC_DEBOUNCE = 1800;
const LOCAL_OWNER_KEY = "vivid:progress-owner:v1";

function currentProgressOwner() {
  try { return localStorage.getItem(LOCAL_OWNER_KEY) || "guest"; } catch { return "guest"; }
}
function parseProgressOwner(value) {
  const marker = String(value || "");
  if (!marker || marker === "guest") return null;
  const split = marker.lastIndexOf("::");
  return split > 0
    ? { uid: marker.slice(0, split), profileId: marker.slice(split + 2) }
    : { uid: marker, profileId: "owner" };
}

function ensureProgressOwner(uid, requestedProfileId = null){
  const profileId = uid ? (requestedProfileId || getActiveProfileId(uid)) : "guest";
  const scopedOwner = uid ? String(uid) + "::" + String(profileId) : null;
  let changed=false;
  let resultPreviousOwner=null;
  try{
    if(uid)seedLegacyOwnerProfileSnapshot({
      storage:localStorage,ownerKey:LOCAL_OWNER_KEY,
      activeKeys:[PROGRESS_KEY,FOR_YOU_CACHE_KEY],
      previousOwner:String(uid),targetOwner:scopedOwner,
      emptyValues:{[PROGRESS_KEY]:"{}",[FOR_YOU_CACHE_KEY]:""}
    });
    const result=switchLocalOwner({
      storage:localStorage,
      ownerKey:LOCAL_OWNER_KEY,
      activeKeys:[PROGRESS_KEY,FOR_YOU_CACHE_KEY],
      uid:scopedOwner,
      emptyValues:{[PROGRESS_KEY]:"{}",[FOR_YOU_CACHE_KEY]:""}
    });
    changed=changed||result.changed;
    resultPreviousOwner=result.previousOwner||null;
  }catch(error){
    console.warn("Vivid could not switch account-local progress snapshots:",error);
  }
  // Tonight's rejected picks live in sessionStorage, not localStorage.
  try{
    if(uid)seedLegacyOwnerProfileSnapshot({
      storage:sessionStorage,ownerKey:"vivid:tonight-owner:v1",
      activeKeys:[TONIGHT_SESSION_KEY],
      previousOwner:String(uid),targetOwner:scopedOwner,
      emptyValues:{[TONIGHT_SESSION_KEY]:""}
    });
    const result=switchLocalOwner({
      storage:sessionStorage,
      ownerKey:"vivid:tonight-owner:v1",
      activeKeys:[TONIGHT_SESSION_KEY],
      uid:scopedOwner,
      emptyValues:{[TONIGHT_SESSION_KEY]:""}
    });
    changed=changed||result.changed;
  }catch(error){
    console.warn("Vivid could not switch account-local Tonight state:",error);
  }
  if(changed){
    const previous=parseProgressOwner(resultPreviousOwner);
    const sameAccount=previous&&uid&&previous.uid===String(uid);
    if(!sameAccount){
      for(const timer of progressTimers.values())window.clearTimeout(timer);
      progressTimers.clear();
      pendingProgress.clear();
    }
    window.dispatchEvent(new CustomEvent("vivid:account-switched",{detail:{uid:uid?String(uid):null}}));
    window.dispatchEvent(new CustomEvent("vivid:progress-changed",{detail:readProgress()}));
  }
}

let firebasePromise = null;
let progressSyncPromise = null;
const pendingProgress = new Map();
const progressTimers = new Map();

function readProgress() {
  try {
    const value = JSON.parse(localStorage.getItem(PROGRESS_KEY));
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

function writeProgress(value) {
  localStorage.setItem(PROGRESS_KEY, JSON.stringify(value));
  window.dispatchEvent(new CustomEvent("vivid:progress-changed", { detail: value }));
}

async function getFirebase() {
  if (!firebasePromise) {
    firebasePromise = Promise.all([
      import("./firebase.js"),
      import("https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js"),
      import("https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js")
    ]).then(([firebase, authSdk, firestoreSdk]) => ({
      ...firebase,
      onAuthStateChanged: authSdk.onAuthStateChanged,
      collection: firestoreSdk.collection,
      deleteDoc: firestoreSdk.deleteDoc,
      doc: firestoreSdk.doc,
      getDocs: firestoreSdk.getDocs,
      getDocsFromServer: firestoreSdk.getDocsFromServer,
      setDoc: firestoreSdk.setDoc
    })).catch(error => {
      firebasePromise = null;
      throw error;
    });
  }
  return firebasePromise;
}

async function getFirebaseAuth() {
  try {
    const { auth } = await getFirebase();
    return auth;
  } catch {
    return null;
  }
}

function progressDocData(contentId, item) {
  const [mediaType = "movie", id = ""] = String(contentId).split(":");
  return {
    id: String(item.id || id),
    media_type: item.media_type || mediaType,
    progress: Math.max(0, Number(item.progress) || 0),
    duration: Math.max(0, Number(item.duration) || 0),
    percentage: Math.max(0, Math.min(100, Number(item.percentage) || 0)),
    completed: Boolean(item.completed),
    ...(item.completedAt ? { completedAt: Number(item.completedAt) } : {}),
    season: item.season == null ? null : Math.max(0, Number(item.season) || 0),
    episode: item.episode == null ? null : Math.max(1, Number(item.episode) || 1),
    title: String(item.title || "").slice(0, 300),
    ...(item.isAnime === true ? { isAnime: true } : {}),
    updatedAt: Number(item.updatedAt) || Date.now()
  };
}

function progressSyncStatus(status, uid, contentId) {
  window.dispatchEvent(new CustomEvent("vivid:sync-status", {
    detail: { store: "progress", status, uid: String(uid || ""), ...(contentId ? { contentId } : {}) }
  }));
}

async function setRemoteProgress(uid, contentId, item, profileId=getActiveProfileId(uid)) {
  try {
    const auth = await getFirebaseAuth();
    if (!auth?.currentUser || String(auth.currentUser.uid) !== String(uid)) throw new Error("Playback progress account changed before sync.");
    await initializeProfileFoundation(auth.currentUser);
    const { db, doc, setDoc } = await getFirebase();
    await setDoc(
      doc(db, "users", uid, "profiles", profileId, "progress", contentId),
      progressDocData(contentId, item),
      { merge: true }
    );
    progressSyncStatus("synced", uid, contentId);
  } catch (error) {
    progressSyncStatus("error", uid, contentId);
    throw error;
  }
}

async function deleteRemoteProgress(uid, contentId, profileId=getActiveProfileId(uid)) {
  const auth = await getFirebaseAuth();
  if (!auth?.currentUser || String(auth.currentUser.uid) !== String(uid)) throw new Error("Playback progress account changed before deletion.");
  await initializeProfileFoundation(auth.currentUser);
  const { db, doc, deleteDoc } = await getFirebase();
  await deleteDoc(doc(db, "users", uid, "profiles", profileId, "progress", contentId));
}

function progressQueueKey(ownerAtQueue, contentId) {
  return JSON.stringify([String(ownerAtQueue || "guest"), String(contentId || "")]);
}

function scheduleRemoteProgress(queueKey) {
  if (progressTimers.has(queueKey)) return;
  const timer = window.setTimeout(async () => {
    progressTimers.delete(queueKey);
    const pending = pendingProgress.get(queueKey);
    pendingProgress.delete(queueKey);
    if (!pending) return;
    try {
      const auth = await getFirebaseAuth();
      const owner = parseProgressOwner(pending.ownerAtQueue);
      if (owner && String(auth?.currentUser?.uid || "") === owner.uid) {
        await setRemoteProgress(owner.uid, pending.contentId, pending.item, owner.profileId);
      }
    } catch (error) {
      pendingProgress.set(queueKey, pending);
      console.warn("Vivid playback progress sync unavailable:", error);
    }
  }, PROGRESS_SYNC_DEBOUNCE);
  progressTimers.set(queueKey, timer);
}

function queueRemoteProgress(contentId, item) {
  const ownerAtQueue = currentProgressOwner();
  const queueKey = progressQueueKey(ownerAtQueue, contentId);
  pendingProgress.set(queueKey, { contentId, item: { ...item }, ownerAtQueue });
  scheduleRemoteProgress(queueKey);
}

function cancelQueuedProgress(contentId, ownerAtWrite = currentProgressOwner()) {
  const queueKey = progressQueueKey(ownerAtWrite, contentId);
  const timer = progressTimers.get(queueKey);
  if (timer) {
    window.clearTimeout(timer);
    progressTimers.delete(queueKey);
  }
  pendingProgress.delete(queueKey);
}

export function getPlaybackProgress(contentId) {
  const item = readProgress()[contentId];
  return item && !item.completed && Number(item.progress) > 0 ? item : null;
}

export function getAllPlaybackProgress() {
  return Object.entries(readProgress()).map(([contentId, item]) => ({ ...item, contentId }));
}

export function savePlaybackProgress(contentId, data = {}) {
  if (!contentId) return;
  const current = readProgress();
  const progress = Math.max(0, Number(data.progress) || 0);
  const duration = Math.max(0, Number(data.duration) || 0);
  const percentage = duration ? Math.min(100, (progress / duration) * 100) : 0;
  current[contentId] = {
    ...current[contentId],
    ...data,
    progress,
    duration,
    percentage,
    completed: false,
    completedAt: null,
    updatedAt: Date.now()
  };
  writeProgress(current);
  queueRemoteProgress(contentId, current[contentId]);
}

export function completePlaybackProgress(contentId, data = {}) {
  if (!contentId) return;
  const ownerAtWrite = currentProgressOwner();
  cancelQueuedProgress(contentId, ownerAtWrite);
  const current = readProgress();
  const existing = current[contentId] || {};
  const duration = Math.max(0, Number(data.duration || existing.duration) || 0);
  current[contentId] = {
    ...existing,
    ...data,
    progress: duration || Number(data.progress || existing.progress) || 0,
    duration,
    percentage: 100,
    completed: true,
    completedAt: Date.now(),
    updatedAt: Date.now()
  };
  writeProgress(current);
  const completed = current[contentId];
  const owner = parseProgressOwner(ownerAtWrite);
  void getFirebaseAuth().then(auth => {
    if (owner && String(auth?.currentUser?.uid || "") === owner.uid) {
      return setRemoteProgress(owner.uid, contentId, completed, owner.profileId);
    }
  }).catch(error => console.warn("Vivid completion sync unavailable:", error));
}

export async function flushPlaybackProgress(contentId) {
  if (!contentId) return;
  const ownerAtWrite = currentProgressOwner();
  cancelQueuedProgress(contentId, ownerAtWrite);
  const current = readProgress()[contentId];
  if (!current) return;
  const owner = parseProgressOwner(ownerAtWrite);
  try {
    const auth = await getFirebaseAuth();
    if (owner && String(auth?.currentUser?.uid || "") === owner.uid) {
      await setRemoteProgress(owner.uid, contentId, current, owner.profileId);
    }
  } catch (error) {
    console.warn("Vivid playback progress flush unavailable:", error);
  }
}

export function removePlaybackProgress(contentId) {
  if (!contentId) return;
  const ownerAtWrite = currentProgressOwner();
  const current = readProgress();
  delete current[contentId];
  writeProgress(current);
  cancelQueuedProgress(contentId, ownerAtWrite);
  const owner = parseProgressOwner(ownerAtWrite);
  void getFirebaseAuth().then(auth => {
    if (owner && String(auth?.currentUser?.uid || "") === owner.uid) {
      return deleteRemoteProgress(owner.uid, contentId, owner.profileId);
    }
  }).catch(error => console.warn("Vivid remote progress removal unavailable:", error));
}

export async function syncPlaybackProgressForUser(user = null) {
  ensureProgressOwner(user?.uid || null);
  if (!user) return readProgress();
  try {
    await initializeProfileFoundation(user);
    const profileId = getActiveProfileId(user.uid);
    ensureProgressOwner(user.uid, profileId);
    const { db, collection, getDocsFromServer } = await getFirebase();
    const snapshot = await getDocsFromServer(collection(db, "users", user.uid, "profiles", profileId, "progress"));
    const auth = await getFirebaseAuth();
    if (String(auth?.currentUser?.uid || "") !== String(user.uid) ||
        (localStorage.getItem(LOCAL_OWNER_KEY) || "guest") !== String(user.uid) + "::" + profileId ||
        getActiveProfileId(user.uid) !== profileId) {
      throw new Error("The signed-in account changed during playback progress sync. Please retry.");
    }
    const local = readProgress();
    let changed = false;

    const remoteKeys = new Set(snapshot.docs.map(snapshotDoc => snapshotDoc.id));
    snapshot.docs.forEach(snapshotDoc => {
      const data = snapshotDoc.data() || {};
      const contentId = snapshotDoc.id;
      const remoteUpdated = Number(data.updatedAt) || 0;
      const localUpdated = Number(local[contentId]?.updatedAt) || 0;
      if (remoteUpdated > 0 && remoteUpdated >= localUpdated) {
        const merged = {
          ...local[contentId],
          ...data,
          updatedAt: remoteUpdated
        };
        if (remoteUpdated > localUpdated || JSON.stringify(merged) !== JSON.stringify(local[contentId])) {
          local[contentId] = merged;
          changed = true;
        }
      } else if (localUpdated > remoteUpdated && local[contentId]) {
        queueRemoteProgress(contentId, local[contentId]);
      }
    });
    Object.entries(local).forEach(([contentId, item]) => {
      if (!remoteKeys.has(contentId) && Number(item?.updatedAt || 0) > 0) {
        queueRemoteProgress(contentId, item);
      }
    });

    if (changed) writeProgress(local);
    return local;
  } catch (error) {
    progressSyncStatus("error", user.uid, "sync");
    console.warn("Vivid playback progress sync failed:", error);
    return readProgress();
  }
}

export function startPlaybackSync() {
  if (progressSyncPromise) return progressSyncPromise;
  window.addEventListener("vivid:profile-changed", event => {
    const uid = String(event.detail?.uid || "");
    if (!uid) return;
    ensureProgressOwner(uid, event.detail?.profileId || null);
    const auth = window.vividAuthUser;
    if (auth?.uid === uid) void syncPlaybackProgressForUser(auth);
  });

  progressSyncPromise = (async () => {
    try {
      const { auth, onAuthStateChanged } = await getFirebase();
      return await new Promise(resolve => {
        let initialStateHandled = false;
        onAuthStateChanged(auth, user => {
          ensureProgressOwner(user?.uid || null);
          if (!user) {
            if (!initialStateHandled) {
              initialStateHandled = true;
              resolve(readProgress());
            }
            return;
          }
          void syncPlaybackProgressForUser(user).then(value => {
            if (!initialStateHandled) {
              initialStateHandled = true;
              resolve(value);
            }
          }).catch(error => {
            console.warn("Vivid playback progress sync failed; local progress is retained:", error);
            if (!initialStateHandled) {
              initialStateHandled = true;
              resolve(readProgress());
            }
          });
        });
      });
    } catch (error) {
      console.warn("Vivid Firebase playback sync unavailable:", error);
      return readProgress();
    }
  })();

  return progressSyncPromise;
}

export function getLatestPlaybackProgress(mediaType, id) {
  const prefix = String(mediaType || "movie") + ":" + String(id);
  const matches = Object.entries(readProgress())
    .filter(([key, item]) => key === prefix || key.startsWith(prefix + ":"))
    .map(([contentId, item]) => ({ ...item, content_id: contentId }))
    .filter(item => Number(item.progress) > 5 && Number(item.duration) > 0 && Number(item.percentage) < 92)
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
  return matches[0] || null;
}

export function getContinueWatching(limit = 10) {
  return Object.entries(readProgress())
    .map(([contentId, item]) => ({ ...item, content_id: contentId }))
    .filter(item => Number(item.progress) > 5 && Number(item.duration) > 0 && Number(item.percentage) < 92)
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
    .slice(0, limit);
}

export function formatProgress(item) {
  const percentage = Math.max(0, Math.min(100, Number(item?.percentage) || 0));
  return Math.round(percentage) + "%";
}

function keyFor(item) {
  return String(item?.media_type || item?.mediaType || "movie") + ":" + String(item?.id);
}

function uniqueByKey(items) {
  const map = new Map();
  items.forEach(item => { if (item?.id != null) map.set(keyFor(item), item); });
  return [...map.values()];
}

function readForYouCache() {
  try { return JSON.parse(localStorage.getItem(FOR_YOU_CACHE_KEY)); } catch { return null; }
}

function writeForYouCache(value) {
  try { localStorage.setItem(FOR_YOU_CACHE_KEY, JSON.stringify(value)); } catch {}
}

export function scoreRecommendationExposure(memory, now = Date.now()) {
  if (!memory || typeof memory !== "object") return { seenPenalty: 0, clickRecovery: 0 };
  const impressions = Math.max(0, Number(memory.impressions) || 0);
  const clicks = Math.max(0, Number(memory.clicks) || 0);
  if (!impressions && !clicks) return { seenPenalty: 0, clickRecovery: 0 };

  // Recent exposure matters most; old impressions should fade instead of
  // permanently burying a title. Missing timestamps get a modest, not full,
  // penalty so legacy memory cannot dominate ranking indefinitely.
  const lastSeen = Number(memory.lastSeen) || 0;
  const ageDays = lastSeen > 0 ? Math.max(0, (now - lastSeen) / 86400000) : 21;
  const recency = Math.pow(0.5, ageDays / 21);
  const seenPenalty = Math.min(5, Math.log2(1 + impressions) * 1.8) * recency;
  // A click is evidence of interest, but does not make the same title immune
  // to rotation. Recovery is deliberately capped below the exposure penalty.
  const clickRecovery = Math.min(seenPenalty * 0.75, clicks * 1.1 * recency);
  return { seenPenalty, clickRecovery };
}

function scoreCandidate(item, taste, progress, feedback, recentGenres = new Set(), recommendationMemory = new Map()) {
  const source = item.raw || item;
  const genreIds = (source.genre_ids || item.genre_ids || []).map(Number);
  const genres = new Set(genreIds);
  // Keep any single preference family bounded so accumulated metadata cannot
  // overwhelm explicit feedback, freshness, or negative preferences.
  const genreScore = Math.min(8, Object.entries(taste.genres || {}).reduce((sum, [id, weight]) =>
    sum + (genres.has(Number(id)) ? Math.max(0, Number(weight) || 0) : 0), 0));
  const mediaScore = Math.max(0, Math.min(3, Number(taste.media?.[item.media_type || "movie"] || 0)));
  const languageScore = Math.max(0, Math.min(3, Number(taste.languages?.[source.original_language] || 0)));
  const countryCodes = source.origin_country || (source.production_countries || []).map(country => country.iso_3166_1).filter(Boolean);
  const countryScore = Math.max(0, Math.min(3, countryCodes.reduce((sum, code) => sum + Number(taste.countries?.[code] || 0), 0)));
  const year = Number(String(source.release_date || source.first_air_date || item.date || "").slice(0, 4));
  const decade = year >= 1900 ? String(Math.floor(year / 10) * 10) : "";
  const decadeScore = decade ? Math.max(0, Math.min(3, Number(taste.decades?.[decade] || 0))) : 0;
  // Bayesian rating confidence prevents a title with a tiny vote sample from
  // outranking consistently well-rated films and series on one lucky score.
  const voteAverage = Math.max(0, Math.min(10, Number(item.vote_average || 0)));
  const voteCount = Math.max(0, Number(item.vote_count || source.vote_count || 0));
  const ratingConfidence = voteCount / (voteCount + 80);
  const adjustedRating = 6.6 * (1 - ratingConfidence) + voteAverage * ratingConfidence;
  const quality = Math.min(1, Math.max(0, adjustedRating / 10));
  const confidenceBonus = ratingConfidence * 0.3;
  const lowRatingPenalty = voteCount >= 40 && voteAverage < 5.2
    ? Math.min(1.5, (5.2 - voteAverage) * 0.75)
    : 0;
  const popularity = Math.min(1, Math.log10(1 + Math.max(0, Number(item.popularity || 0))) / 4);
  const feedbackBoost = feedback[keyFor(item)]?.kind === "like" ? 6 : 0;

  // Negative feedback is a soft, explainable preference penalty in addition
  // to exact-title exclusion. Legacy feedback without metadata remains safe.
  const notForMeGenres = new Set(Object.values(feedback)
    .filter(entry => entry?.kind === "not_for_me" && Array.isArray(entry.genre_ids))
    .flatMap(entry => entry.genre_ids.map(Number).filter(Number.isFinite)));
  const dislikePenalty = Math.min(5, genreIds.filter(id => notForMeGenres.has(Number(id))).length * 1.5);

  // Use cast/crew affinity when a candidate response actually contains credits.
  // Most discovery responses do not, so missing metadata never triggers a request
  // or invents an actor/director match.
  const credits = source.credits || item.credits || {};
  const castIds = new Set((credits.cast || source.cast || item.cast || []).map(person => String(person.id ?? person)));
  const directorIds = new Set([...(credits.crew || source.crew || item.crew || [])]
    .filter(person => !person.job || ["Director", "Creator"].includes(person.job))
    .map(person => String(person.id ?? person)));
  const actorScore = Math.min(2.5, Object.entries(taste.actors || {}).reduce((sum, [id, weight]) =>
    sum + (castIds.has(String(id)) ? Math.max(0, Number(weight) || 0) : 0), 0));
  const directorScore = Math.min(2.5, Object.entries(taste.directors || {}).reduce((sum, [id, weight]) =>
    sum + (directorIds.has(String(id)) ? Math.max(0, Number(weight) || 0) : 0), 0));

  const { seenPenalty, clickRecovery } = scoreRecommendationExposure(recommendationMemory.get(keyFor(item)));
  const recentGenreBoost = genreIds.filter(id => recentGenres.has(Number(id))).slice(0, 2).length * .75;
  const releaseValue = source.release_date || source.first_air_date || item.date || "";
  const releaseTime = Date.parse(releaseValue);
  const ageDays = Number.isFinite(releaseTime) ? Math.max(0, (Date.now() - releaseTime) / 86400000) : Infinity;
  const freshness = Number.isFinite(ageDays) ? Math.max(0, 1 - (ageDays / 180)) : 0;

  // Progress uses typed identities and preserves independent TV episode records.
  const progressKey = keyFor(item);
  const exactProgress = progress[progressKey];
  const episodeProgress = item.media_type === "tv"
    ? Object.entries(progress)
        .filter(([key, value]) => key.startsWith(progressKey + ":") && value && !value.completed)
        .sort((a, b) => Number(b[1].updatedAt || 0) - Number(a[1].updatedAt || 0))[0]?.[1]
    : null;
  const activeProgress = exactProgress && !exactProgress.completed ? exactProgress : episodeProgress;
  const progressPercent = Math.max(0, Math.min(100, Number(activeProgress?.percentage) || 0));
  const progressPenalty = item.media_type !== "tv" && exactProgress?.completed
    ? 10
    : activeProgress
      ? progressPercent >= 92 ? 5 : progressPercent >= 50 ? 2.5 : 1.2
      : 0;

  return genreScore * 5.4 + mediaScore * 1.9 + languageScore * .55 + countryScore * .35 +
    decadeScore * .3 + actorScore * 1.1 + directorScore * 1.25 + quality * 1.4 + confidenceBonus - lowRatingPenalty +
    popularity * .8 + feedbackBoost + recentGenreBoost + freshness * .55 -
    seenPenalty + clickRecovery - progressPenalty - dislikePenalty;
}

function rankForYou(candidates, taste, progress, feedback, excluded, limit, recentGenres = new Set(), recommendationMemory = new Map(), enforceDiversity = true) {
  const ranked = uniqueByKey(candidates)
    .filter(item => !excluded.has(keyFor(item)))
    .map(item => ({ item, score: scoreCandidate(item, taste, progress, feedback, recentGenres, recommendationMemory) }))
    .sort((a, b) => b.score - a.score);

  const out = [];
  const genreCounts = new Map();
  const typeCounts = { movie: 0, tv: 0 };

  for (const entry of ranked) {
    if (out.length >= limit) break;
    const item = entry.item;
    const type = item.media_type || "movie";
    const genres = (item.raw?.genre_ids || item.genre_ids || []).filter(id => taste.genres?.[id]);
    const dominantGenre = genres[0];
    const secondaryGenre = genres.find(id => id !== dominantGenre);
    if (enforceDiversity && dominantGenre && (genreCounts.get(dominantGenre) || 0) >= 3) continue;
    if (enforceDiversity && out.length >= 5 && typeCounts[type] >= Math.ceil(limit * .7)) continue;

    // Penalize a title that only repeats an already dominant genre.
    // The score remains visible so strong matches can still win.
    const repetitionPenalty = dominantGenre
      ? Math.min(2.2, (genreCounts.get(dominantGenre) || 0) * .65)
      : 0;
    const knownGenreCount = genres.filter(id => genreCounts.has(id)).length;
    const exploration = knownGenreCount === 0 ? .9 : knownGenreCount === 1 && dominantGenre !== undefined ? .3 : 0;
    const discoveryScore = entry.score - repetitionPenalty + exploration + (secondaryGenre && !genreCounts.has(secondaryGenre) ? .35 : 0);

    const source = item.raw || item;
    const languageMatch = Boolean(source.original_language && taste.languages?.[source.original_language]);
    const countryMatch = (source.origin_country || []).some(code => taste.countries?.[code]);
    const recentMatch = (source.genre_ids || []).some(id => recentGenres.has(Number(id)));
    const credits = source.credits || item.credits || {};
    const castIds = new Set((credits.cast || source.cast || item.cast || []).map(person => String(person.id ?? person)));
    const directorIds = new Set([...(credits.crew || source.crew || item.crew || [])]
      .filter(person => !person.job || ["Director", "Creator"].includes(person.job))
      .map(person => String(person.id ?? person)));
    const actorMatch = Object.entries(taste.actors || {}).some(([id, weight]) => Number(weight) > 0 && castIds.has(String(id)));
    const directorMatch = Object.entries(taste.directors || {}).some(([id, weight]) => Number(weight) > 0 && directorIds.has(String(id)));
    let recommendationReason = "Picked for you";
    if (actorMatch) recommendationReason = "Because you like this cast";
    else if (directorMatch) recommendationReason = "Because you like this director";
    else if (exploration > .5) recommendationReason = "A discovery that fits your taste";
    else if (dominantGenre) recommendationReason = "Because it matches your taste";
    else if (recentMatch) recommendationReason = "Because you've been watching this lately";
    else if (languageMatch) recommendationReason = "Because you enjoy this language";
    else if (countryMatch) recommendationReason = "Because you enjoy this kind of cinema";

    out.push({
      ...item,
      recommendationScore: discoveryScore,
      recommendationReason
    });
    typeCounts[type] = (typeCounts[type] || 0) + 1;
    (item.raw?.genre_ids || item.genre_ids || []).filter(id => taste.genres?.[id]).slice(0, 2).forEach(id =>
      genreCounts.set(id, (genreCounts.get(id) || 0) + 1)
    );
  }
  return out;
}

export function rankIntentCandidates(candidates, options = {}) {
  const taste = options.taste || {};
  const progress = options.progress || {};
  const feedback = options.feedback || {};
  const excluded = options.excluded instanceof Set ? options.excluded : new Set(options.excluded || []);
  const limit = Math.max(1, Math.min(40, Number(options.limit) || 18));
  const recentGenres = options.recentGenres instanceof Set ? options.recentGenres : new Set(options.recentGenres || []);
  const ranked = rankForYou(candidates, taste, progress, feedback, excluded, limit, recentGenres, options.recommendationMemory || new Map(), false);
  if (!options.moodQuery) return ranked;
  return ranked.map(item => {
    const moodFit = scoreMoodFit(options.moodQuery, item);
    return {
      ...item,
      moodFitScore: moodFit.score,
      recommendationReason: moodFit.score >= 1.35
        ? "Fits your " + moodFit.mood + " mood"
        : item.recommendationReason
    };
  }).sort((a, b) =>
    Number(b.moodFitScore || 0) - Number(a.moodFitScore || 0) ||
    Number(b.recommendationScore || 0) - Number(a.recommendationScore || 0)
  );
}

async function getRecommendationSeeds() {
  const library = getLocalLibrary();
  const feedback = getFeedbackState();
  return uniqueByKey([
    ...(Object.values(feedback).filter(item => item.kind === "like")),
    ...(library.favorites || []),
    ...(library.history || []).filter(item => Number(item.completion || 0) >= 25),
    ...(library.watchLater || [])
  ]).sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)).slice(0, 8);
}


function readTonightSession() {
  try { const value = JSON.parse(sessionStorage.getItem(TONIGHT_SESSION_KEY)); return value && typeof value === "object" ? value : { rejected: [] }; } catch { return { rejected: [] }; }
}
function writeTonightSession(value) {
  try { sessionStorage.setItem(TONIGHT_SESSION_KEY, JSON.stringify(value)); } catch {}
}
function getTonightRejected() { return new Set(readTonightSession().rejected || []); }
function rejectTonight(item) {
  const state = readTonightSession();
  const k = keyFor(item);
  state.rejected = [...new Set([...(state.rejected || []), k])].slice(-40);
  writeTonightSession(state);
}
function tonightScore(item, taste, progress, feedback) {
  const genres = new Set(item.genre_ids || []);
  const genre = Object.entries(taste.genres || {}).reduce((sum, [id, weight]) => sum + (genres.has(Number(id)) ? Number(weight) : 0), 0);
  const quality = Math.min(1, Math.max(0, Number(item.vote_average || 0) / 10));
  const popularity = Math.min(1, Math.log10(1 + Math.max(0, Number(item.popularity || 0))) / 4);
  const media = Number(taste.media?.[item.media_type || "movie"] || 0);
  const liked = feedback[keyFor(item)]?.kind === "like" ? 5 : 0;
  const unfinished = progress[keyFor(item)] && !progress[keyFor(item)].completed ? -4 : 0;
  return genre * 5.8 + media * 1.5 + quality * 2.2 + popularity * .65 + liked + unfinished;
}
export async function getTonightPick(options = {}) {
  const ownerAtStart = currentProgressOwner();
  const limit = Math.max(1, Math.min(20, Number(options.limit) || 12));
  const taste = await getTasteProfile();
  if (currentProgressOwner() !== ownerAtStart) return [];
  const progress = readProgress();
  const feedback = getFeedbackState();
  const library = getLocalLibrary();
  const excluded = new Set([...getNotForMeKeys(), ...getTonightRejected()]);
  const watched = new Set((library.history || []).map(keyFor));
  const seeds = await getRecommendationSeeds();
  if (currentProgressOwner() !== ownerAtStart) return [];
  const calls = [];
  seeds.slice(0, 6).forEach(seed => calls.push(seed.media_type === "tv" ? tmdbApi.tvRecommendations(seed.id) : tmdbApi.movieRecommendations(seed.id)));
  const topGenres = Object.entries(taste.genres || {}).sort((a,b) => Number(b[1]) - Number(a[1])).slice(0, 4).map(([id]) => id).join("|");
  if (topGenres) {
    calls.push(tmdbApi.discoverMovies({ with_genres: topGenres, sort_by: "popularity.desc", vote_count_gte: 100, page: 1 }));
    calls.push(tmdbApi.discoverTv({ with_genres: topGenres, sort_by: "popularity.desc", vote_count_gte: 50, page: 1 }));
  } else {
    calls.push(tmdbApi.trending("all", "week", 1));
    calls.push(tmdbApi.popularMovies(1));
  }
  const responses = await Promise.allSettled(calls);
  if (currentProgressOwner() !== ownerAtStart) return [];
  const candidates = uniqueByKey(responses.flatMap(result => result.status === "fulfilled" ? normalizeResults(result.value?.results || []) : []))
    .filter(item => !excluded.has(keyFor(item)) && !watched.has(keyFor(item)));
  return candidates.map(item => ({ ...item, tonightScore: tonightScore(item, taste, progress, feedback) }))
    .sort((a,b) => b.tonightScore - a.tonightScore)
    .slice(0, limit);
}
export function dismissTonightPick(item) {
  if (item) {
    rejectTonight(item);
    recordBehavior("pick_for_me_rejected", item, { reason: "not_tonight" });
  }
}

export async function getPersonalRecommendations(limit = 12) {
  const ownerAtStart = currentProgressOwner();
  const library = getLocalLibrary();
  const progress = readProgress();
  const feedback = getFeedbackState();
  const taste = await getTasteProfile();
  if (currentProgressOwner() !== ownerAtStart) return [];
  const observed = [...(library.history || []), ...(library.favorites || []), ...(library.watchLater || [])];
  const seeds = await getRecommendationSeeds();
  if (currentProgressOwner() !== ownerAtStart) return [];
  if (!seeds.length && !Object.keys(taste.genres || {}).length) return [];

  const excluded = new Set([
    ...observed.map(keyFor),
    ...getNotForMeKeys()
  ]);
  const recommendationMemory = getRecommendationMemory();
  const recentGenres = new Set(
    (library.history || [])
      .slice()
      .sort((a, b) => Number(b.lastWatchedAt || b.updatedAt || 0) - Number(a.lastWatchedAt || a.updatedAt || 0))
      .slice(0, 5)
      .flatMap(item => item.genre_ids || [])
      .map(Number)
  );
  const recommendationMemoryFingerprint = [...recommendationMemory.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([contentId, memory]) => contentId + ":" + memory.impressions + ":" + memory.clicks + ":" + memory.lastSeen)
    .join(",");

  const fingerprint = [
    "rankingVersion:4",
    "limit:" + Math.max(1, Math.min(40, Number(limit) || 12)),
    ...Object.entries(feedback).map(([k, v]) => k + ":" + v.kind + ":" + v.updatedAt),
    ...Object.entries(progress).map(([k, v]) => k + ":" + v.updatedAt),
    "recent:" + (library.history || []).slice(0, 5).map(item => keyFor(item) + ":" + (item.lastWatchedAt || item.updatedAt || "")).join(","),
    "library:" + observed.map(item => keyFor(item) + ":" + Number(item.updatedAt || item.lastWatchedAt || 0)).sort().join(","),
    "recommendationMemory:" + recommendationMemoryFingerprint,
    "taste:" + Number(taste.updatedAt || 0),
    "rotation:" + new Date().toISOString().slice(0, 10)
  ].sort().join("|");

  const cached = readForYouCache();
  if (cached?.version === 4 && cached?.fingerprint === fingerprint && Date.now() - Number(cached.updatedAt || 0) < FOR_YOU_CACHE_TTL) {
    return (cached.items || []).filter(item => !excluded.has(keyFor(item))).slice(0, limit);
  }

  const calls = seeds.slice(0, 6).map(seed =>
    seed.media_type === "tv"
      ? tmdbApi.tvRecommendations(seed.id)
      : tmdbApi.movieRecommendations(seed.id)
  );

  const topGenres = Object.entries(taste.genres || {}).sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 4).map(([id]) => id).join("|");
  if (topGenres) {
    calls.push(tmdbApi.discoverMovies({ with_genres: topGenres, sort_by: "popularity.desc", vote_count_gte: 100, page: 1 }));
    calls.push(tmdbApi.discoverTv({ with_genres: topGenres, sort_by: "popularity.desc", vote_count_gte: 50, page: 1 }));
  }

  const responses = await Promise.allSettled(calls);
  const candidates = responses.flatMap(result =>
    result.status === "fulfilled" ? normalizeResults(result.value?.results || []) : []
  );
  const discoveryCalls = [];
  const preferredLanguages = Object.entries(taste.languages || {}).sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 2).map(([code]) => code);
  if (preferredLanguages.length) {
    discoveryCalls.push(tmdbApi.discoverMovies({ sort_by: "vote_average.desc", vote_count_gte: 250, with_original_language: preferredLanguages[0], page: 1 }));
  }
  const discoveryResponses = await Promise.allSettled(discoveryCalls);
  if (currentProgressOwner() !== ownerAtStart) return [];
  const discoveryCandidates = discoveryResponses.flatMap(result =>
    result.status === "fulfilled" ? normalizeResults(result.value?.results || []) : []
  );

  const items = rankForYou([...candidates, ...discoveryCandidates], taste, progress, feedback, excluded, limit, recentGenres, recommendationMemory);
  writeForYouCache({ version: 4, fingerprint, updatedAt: Date.now(), items });

  return items;
}

export function collectIntentCandidates(responses = []) {
  const successful = responses.filter(result => result?.status === "fulfilled");
  const candidates = successful.flatMap(result => Array.isArray(result.value) ? result.value : []);
  if (candidates.length || successful.length === responses.length) return candidates;

  // An empty success plus a failed sibling request is not proof that the
  // whole mixed-media search had zero matches.
  const failure = responses.find(result => result?.status === "rejected");
  if (failure) throw failure.reason;
  return candidates;
}

export async function getPlotMatchRecommendations(intent = {}, limit = 18, options = {}) {
  const ownerAtStart = currentProgressOwner();
  const query = String(intent.query || "").trim();
  const requestedType = ["movie", "tv"].includes(intent.mediaType) ? intent.mediaType : "all";
  const mediaTypes = requestedType === "all" ? ["movie", "tv"] : [requestedType];
  const localQueries = buildPlotKeywordQueries(query, 10);
  const localClues = extractPlotClues(query, 12);
  const recognizedConcepts = getPlotConceptPhrases(query);
  // Local Vivid intelligence gets first refusal. Only ask the cloud model to
  // expand genuinely weak memories; clear, clue-rich searches stay local.
  const localSignalStrength = localClues.length + recognizedConcepts.length * 2;
  const shouldUseAi = !options.localOnly && localSignalStrength < 6;
  let recallResult = {
    clues: localClues,
    available: false,
    message: options.localOnly
      ? "Vivid is matching your clues locally; no cloud request was made."
      : shouldUseAi
        ? "Local clues are sparse; Vivid AI may help expand this memory."
        : "Local Vivid intelligence found enough clues; cloud AI was not needed."
  };
  if (shouldUseAi) {
    try {
      const { getRecallClues } = await import("./cloudflare-ai.js");
      recallResult = await getRecallClues(query, localClues);
    } catch (error) {
      // A missing Cloudflare AI binding, provider failure, or sign-in issue must not
      // prevent the existing local Vivid Recall search from working.
      console.warn("Vivid Recall AI setup is not ready; keeping local matching.", error);
    }
  }
  if (currentProgressOwner() !== ownerAtStart) return [];
  const plotClues = Array.isArray(recallResult?.clues) && recallResult.clues.length
    ? recallResult.clues
    : localClues;
  const aiQueries = buildPlotKeywordQueries([query, ...plotClues.slice(0, 4)].join(" "), 10);
  const queries = [...new Set([...localQueries, ...aiQueries])].slice(0, 12);
  if (!queries.length) return [];
  window.dispatchEvent(new CustomEvent("vivid:plot-search-status", {
    detail: {
      available: Boolean(recallResult?.available),
      localOnly: !recallResult?.available,
      message: String(recallResult?.message || "Vivid Recall is using local clue extraction and catalogue matching.")
    }
  }));
  const keywordResponses = await Promise.allSettled(queries.map(searchQuery => tmdbApi.searchKeywords(searchQuery)));
  if (currentProgressOwner() !== ownerAtStart) return [];
  const allKeywordResponses = keywordResponses;

  const keywordMap = new Map();
  allKeywordResponses.forEach((result, index) => {
    if (result.status !== "fulfilled") return;
    (result.value?.results || []).slice(0, 5).forEach(keyword => {
      if (keyword?.id == null || !keyword?.name) return;
      const relevance = Math.max(
        scorePlotCandidate(intent.query || "", { title: keyword.name, overview: keyword.name }),
        scorePlotCandidate((plotClues).join(" "), { title: keyword.name, overview: keyword.name })
      );
      const existing = keywordMap.get(String(keyword.id));
      if (!existing || relevance > existing.relevance) {
        keywordMap.set(String(keyword.id), { id: String(keyword.id), relevance, queryIndex: index });
      }
    });
  });
  const keywordIds = [...keywordMap.values()]
    .sort((a, b) => b.relevance - a.relevance || a.queryIndex - b.queryIndex)
    .slice(0, 8)
    .map(item => item.id);

  const hasSpecificFilters = Boolean(intent.genre || intent.runtimeMax || intent.year || intent.decade || intent.country || intent.language || intent.anime);
  const calls = [];
  if (keywordIds.length) {
    for (const type of mediaTypes) {
      const genreId = intent.genreIds?.[type] ?? intent.genre?.[type === "movie" ? "movieId" : "tvId"];
      if (intent.genre && !genreId) continue;
      const params = {
        with_keywords: keywordIds.join("|"),
        sort_by: "popularity.desc",
        page: 1,
        include_adult: false,
        "vote_count.gte": type === "movie" ? 10 : 5
      };
      if (genreId) params.with_genres = String(genreId);
      if (intent.runtimeMax) params["with_runtime.lte"] = String(Math.max(1, Number(intent.runtimeMax)));
      if (intent.year) {
        if (type === "movie") params.primary_release_year = String(intent.year);
        else params.first_air_date_year = String(intent.year);
      }
      if (intent.decade) {
        if (type === "movie") {
          params["primary_release_date.gte"] = String(intent.decade) + "-01-01";
          params["primary_release_date.lte"] = String(Number(intent.decade) + 9) + "-12-31";
        } else {
          params["first_air_date.gte"] = String(intent.decade) + "-01-01";
          params["first_air_date.lte"] = String(Number(intent.decade) + 9) + "-12-31";
        }
      }
      if (intent.country) params.with_origin_country = String(intent.country);
      if (intent.language) params.with_original_language = String(intent.language);
      if (intent.anime) {
        if (!intent.language) params.with_original_language = "ja";
        if (type === "tv" && !intent.country) params.with_origin_country = "JP";
      }
      calls.push((type === "tv" ? tmdbApi.discoverTv(params) : tmdbApi.discoverMovies(params))
        .then(response => normalizeResults(response?.results || [], type)));
    }
  }

  // A title lookup is a useful fallback when the description accidentally
  // contains a remembered title or subtitle. Only use it when there are no
  // structured filters to bypass, and respect the requested media type.
  if (!hasSpecificFilters) {
    for (const type of mediaTypes) {
      calls.push((type === "tv" ? tmdbApi.searchTv(query) : tmdbApi.searchMovies(query))
        .then(response => normalizeResults(response?.results || [], type)));
    }
  }
  const responses = await Promise.allSettled(calls);
  if (currentProgressOwner() !== ownerAtStart) return [];
  let candidates = [];
  try { candidates = collectIntentCandidates(responses); } catch {}
  let scored = scorePlotCandidates(intent.query || "", uniqueByKey(candidates), plotClues);

  // TMDB keyword tagging is incomplete, and natural-language title search is also weak. Broaden
  // the catalogue scan when the first pass returns too few candidates or only
  // weak evidence; use two pages per requested media type, still respecting
  // the same verified user constraints. This is not an exhaustive catalogue scan.
  if (scored.length < 3 || Number(scored[0]?.plotScore || 0) < 12) {
    const fallbackCalls = [];
    for (const type of mediaTypes) {
      const genreId = intent.genreIds?.[type] ?? intent.genre?.[type === "movie" ? "movieId" : "tvId"];
      if (intent.genre && !genreId) continue;
      const params = {
        sort_by: "popularity.desc",
        page: 1,
        include_adult: false,
        "vote_count.gte": type === "movie" ? 10 : 5
      };
      if (genreId) params.with_genres = String(genreId);
      if (intent.runtimeMax) params["with_runtime.lte"] = String(Math.max(1, Number(intent.runtimeMax)));
      if (intent.year) {
        if (type === "movie") params.primary_release_year = String(intent.year);
        else params.first_air_date_year = String(intent.year);
      }
      if (intent.decade) {
        if (type === "movie") {
          params["primary_release_date.gte"] = String(intent.decade) + "-01-01";
          params["primary_release_date.lte"] = String(Number(intent.decade) + 9) + "-12-31";
        } else {
          params["first_air_date.gte"] = String(intent.decade) + "-01-01";
          params["first_air_date.lte"] = String(Number(intent.decade) + 9) + "-12-31";
        }
      }
      if (intent.country) params.with_origin_country = String(intent.country);
      if (intent.language) params.with_original_language = String(intent.language);
      if (intent.anime) {
        params.with_original_language = "ja";
        if (type === "tv") params.with_origin_country = "JP";
      }
      for (const page of [1, 2, 3]) {
        fallbackCalls.push((type === "tv"
          ? tmdbApi.discoverTv({ ...params, page })
          : tmdbApi.discoverMovies({ ...params, page }))
          .then(response => normalizeResults(response?.results || [], type)));
      }
    }
    const fallbackResponses = await Promise.allSettled(fallbackCalls);
    if (currentProgressOwner() !== ownerAtStart) return [];
    let fallbackCandidates = [];
    try {
      fallbackCandidates = collectIntentCandidates(fallbackResponses);
    } catch (error) {
      if (!responses.some(result => result.status === "fulfilled")) throw error;
    }
    // Keep the first-pass matches and supplement them with broader catalogue
    // candidates; replacing the list here can discard a valid partial match.
    candidates = uniqueByKey([...candidates, ...fallbackCandidates]);
    scored = scorePlotCandidates(intent.query || "", candidates, plotClues);
  }
  if (!scored.length) return [];

  const library = getLocalLibrary();
  const feedback = getFeedbackState();
  const progress = readProgress();
  const taste = await getTasteProfile();
  if (currentProgressOwner() !== ownerAtStart) return [];
  // A remembered-plot query is direct search, not a recommendation request.
  // Previously watched, favorited, or disliked titles must remain discoverable.
  const recentGenres = new Set(
    (library.history || [])
      .slice()
      .sort((a, b) => Number(b.lastWatchedAt || b.updatedAt || 0) - Number(a.lastWatchedAt || a.updatedAt || 0))
      .slice(0, 5)
      .flatMap(item => item.genre_ids || item.raw?.genre_ids || [])
      .map(Number)
  );
  const ranked = rankIntentCandidates(scored, {
    taste, progress, feedback, excluded: new Set(), limit: Math.min(40, Math.max(1, Number(limit) || 18)),
    recentGenres, recommendationMemory: getRecommendationMemory(), moodQuery: query
  });
  return ranked
    .map(item => ({ ...item, recommendationReason: "Possible match for your remembered plot", plotMatchScore: item.plotScore }))
    .sort((a, b) => Number(b.plotMatchScore || 0) - Number(a.plotMatchScore || 0) ||
      Number(b.recommendationScore || 0) - Number(a.recommendationScore || 0))
    .slice(0, Math.min(40, Math.max(1, Number(limit) || 18)));
}

export async function getIntentRecommendations(intent = {}, limit = 18) {
  const ownerAtStart = currentProgressOwner();
  const safeLimit = Math.max(1, Math.min(40, Number(limit) || 18));
  const requestedType = ["movie", "tv"].includes(intent.mediaType) ? intent.mediaType : "all";
  const mediaTypes = requestedType === "all" ? ["movie", "tv"] : [requestedType];
  const calls = mediaTypes.flatMap(type => {
    const genreId = intent.genreIds?.[type] ?? intent.genre?.[type === "movie" ? "movieId" : "tvId"];
    // Do not fill a genre-constrained search with unrelated TV titles when
    // the catalogue has no corresponding TV genre filter.
    if (intent.genre && !genreId) return [];
    const params = {
      sort_by: "popularity.desc",
      page: 1,
      include_adult: false,
      "vote_count.gte": type === "movie" ? 40 : 20
    };
    if (genreId) params.with_genres = String(genreId);
    if (intent.runtimeMax) params["with_runtime.lte"] = String(Math.max(1, Number(intent.runtimeMax)));
    if (intent.year) {
      if (type === "movie") params.primary_release_year = String(intent.year);
      else params.first_air_date_year = String(intent.year);
    }
    if (intent.decade) {
      if (type === "movie") {
        params["primary_release_date.gte"] = String(intent.decade) + "-01-01";
        params["primary_release_date.lte"] = String(Number(intent.decade) + 9) + "-12-31";
      } else {
        params["first_air_date.gte"] = String(intent.decade) + "-01-01";
        params["first_air_date.lte"] = String(Number(intent.decade) + 9) + "-12-31";
      }
    }
    if (intent.country) params.with_origin_country = String(intent.country);
    if (intent.language) params.with_original_language = String(intent.language);
    if (intent.anime) {
      params.with_original_language = "ja";
      if (type === "tv") params.with_origin_country = "JP";
    }
    return [(type === "tv" ? tmdbApi.discoverTv(params) : tmdbApi.discoverMovies(params))
      .then(response => normalizeResults(response?.results || [], type))];
  });

  const responses = await Promise.allSettled(calls);
  if (currentProgressOwner() !== ownerAtStart) return [];
  // Distinguish a genuine zero-match result from total catalogue/network failure.
  // Partial success is still useful; only reject when every request failed.
  const candidates = collectIntentCandidates(responses);
  if (!candidates.length) return [];

  const library = getLocalLibrary();
  const feedback = getFeedbackState();
  const progress = readProgress();
  const taste = await getTasteProfile();
  if (currentProgressOwner() !== ownerAtStart) return [];
  const observed = [...(library.history || []), ...(library.favorites || []), ...(library.watchLater || [])];
  const excluded = new Set([...observed.map(keyFor), ...getNotForMeKeys()]);
  const recentGenres = new Set(
    (library.history || [])
      .slice()
      .sort((a, b) => Number(b.lastWatchedAt || b.updatedAt || 0) - Number(a.lastWatchedAt || a.updatedAt || 0))
      .slice(0, 5)
      .flatMap(item => item.genre_ids || item.raw?.genre_ids || [])
      .map(Number)
  );
  const ranked = rankIntentCandidates(candidates, {
    taste,
    progress,
    feedback,
    excluded,
    limit: safeLimit,
    recentGenres,
    recommendationMemory: getRecommendationMemory(),
    moodQuery: intent.query
  });
  return ranked.map(item => ({
    ...item,
    recommendationReason: intent.constraints?.length
      ? "Matches your filters: " + intent.constraints.slice(0, 3).join(" · ")
      : item.recommendationReason
  }));
}

export async function getBecauseYouLiked(limit = 12) {
  const ownerAtStart = currentProgressOwner();
  const feedback = getFeedbackState();
  const liked = Object.values(feedback)
    .filter(item => item.kind === "like")
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
  if (!liked.length) return [];

  const seed = liked[0];
  try {
    const response = seed.media_type === "tv"
      ? await tmdbApi.tvRecommendations(seed.id)
      : await tmdbApi.movieRecommendations(seed.id);
    if (currentProgressOwner() !== ownerAtStart) return [];
    const excluded = new Set([...getNotForMeKeys(), keyFor(seed)]);
    const items = normalizeResults(response?.results || [])
      .filter(item => !excluded.has(keyFor(item)))
      .slice(0, limit)
      .map(item => ({ ...item, recommendationReason: "Because you liked " + seed.title }));
    recordBehavior("recommendation_row_view", seed, { reason: "because_you_liked" });
    return items;
  } catch {
    return [];
  }
}

export function getRecommendationStrength() {
  return getTasteStrength();
}

if (typeof window !== "undefined") {
  // Keep progress ownership aligned on Library and recommendation surfaces too.
  void startPlaybackSync();
  window.addEventListener("online", () => {
    void getFirebaseAuth().then(auth => {
      if (auth?.currentUser) return syncPlaybackProgressForUser(auth.currentUser);
    }).catch(error => {
      console.warn("Vivid playback progress retry after reconnect failed:", error);
    });
  });
}
