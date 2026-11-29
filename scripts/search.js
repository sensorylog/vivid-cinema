import { searchContent, mergeSearchCatalogueResults } from "./content.js";
import { tmdbApi } from "./tmdb.js";
import { normalizeResults } from "./media.js";
import { parseIntent } from "./intent-parser.js";
import { getTasteProfile } from "./intelligence.js";
import { getProviderCountry } from "./provider-region.js";
import { filterAllowedTitles } from "./parental-controls.js";
import { isExplicitSexualSearchIntent, isExplicitlyAdultTitle } from "./adult-content-policy.js";

const RECENT_KEY_PREFIX = "vivid:search:recent:v2:";
const LEGACY_RECENT_KEY = "vivid:search:recent:v1";
const MAX_RECENT = 8;
let recentSearchOwner = "guest";
let recentSearchOwnerReady = false;

export function recentSearchStorageKey(owner) {
  return RECENT_KEY_PREFIX + encodeURIComponent(owner ? String(owner) : "guest");
}

export function setRecentSearchOwner(uid = null) {
  recentSearchOwner = uid ? String(uid) : "guest";
  recentSearchOwnerReady = true;
  try { localStorage.removeItem(LEGACY_RECENT_KEY); } catch {}
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("vivid:search-history-ready", {
      detail: { owner: recentSearchOwner }
    }));
  }
}

const GENRE_HINTS = Object.freeze({
  action: [28], adventure: [12], animation: [16], comedy: [35], crime: [80],
  documentary: [99], drama: [18], horror: [27], mystery: [9648], romance: [10749],
  "science fiction": [878], "sci fi": [878], fantasy: [14], thriller: [53],
  war: [10752], western: [37], family: [10751], history: [36], music: [10402],
  "tv movie": [10770]
});

const TYPE_HINTS = Object.freeze({
  movie: "movie", movies: "movie", film: "movie", films: "movie",
  tv: "tv", series: "tv", show: "tv", shows: "tv", drama: null
});

function normalizeQuery(value) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, 120);
}

function readRecent(owner = recentSearchOwner) {
  if (owner == null) return [];
  try {
    const value = JSON.parse(localStorage.getItem(recentSearchStorageKey(owner)) || "[]");
    return Array.isArray(value) ? value.filter(Boolean).slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function writeRecent(items, owner = recentSearchOwner) {
  if (owner == null) return;
  try {
    localStorage.setItem(recentSearchStorageKey(owner), JSON.stringify(items.slice(0, MAX_RECENT)));
  } catch {}
}

export function getRecentSearchOwner() {
  return recentSearchOwnerReady ? recentSearchOwner : null;
}

export function getRecentSearches() {
  return recentSearchOwnerReady ? readRecent(recentSearchOwner) : [];
}

export function rememberSearch(query, owner = undefined) {
  const q = normalizeQuery(query);
  const targetOwner = owner === undefined ? getRecentSearchOwner() : owner;
  if (targetOwner == null || q.length < 2) return;
  const next = [q, ...readRecent(targetOwner).filter(item => item.toLowerCase() !== q.toLowerCase())];
  writeRecent(next, targetOwner);
}

export function clearRecentSearches() {
  if (!recentSearchOwnerReady) return;
  try { localStorage.removeItem(recentSearchStorageKey(recentSearchOwner)); } catch {}
}

if (typeof window !== "undefined") {
  window.addEventListener("vivid:auth-ready", event => {
    setRecentSearchOwner(event.detail?.uid || null);
  });
}

export function getSearchIntent(query) {
  const q = normalizeQuery(query).toLowerCase();
  const genres = Object.entries(GENRE_HINTS)
    .filter(([label]) => q.includes(label))
    .flatMap(([, ids]) => ids)
    .filter((id, index, list) => list.indexOf(id) === index);
  const typeQuery = q.replace(/\bapple\s+tv(?:\+| plus)?\b/gi, " ");
  const type = Object.entries(TYPE_HINTS).find(([label]) => new RegExp("\\b" + label + "\\b").test(typeQuery))?.[1] || null;
  const similarity = q.match(/^(?:(?:movies?|films?|tv shows?|series)\s+)?(?:like|similar to|similar)\s+(.+)$/i)?.[1]?.trim() || "";
  const people = /\b(actor|actress|director|creator|cast)\b/.test(q);
  return { query: normalizeQuery(query), genres, type, similarity, people };
}

function tokens(value) {
  return normalizeQuery(value).toLowerCase().split(/[^a-z0-9]+/).filter(token => token.length > 1);
}

function tokenOverlap(queryTokens, title) {
  const titleTokens = new Set(tokens(title));
  return queryTokens.reduce((score, token) => score + (titleTokens.has(token) ? 1 : 0), 0);
}

const WATCH_PROVIDER_HINTS = Object.freeze([
  { key: "netflix", name: "Netflix", aliases: ["netflix"], pattern: /\bnetflix\b/i },
  { key: "prime-video", name: "Prime Video", aliases: ["prime video", "amazon prime video", "amazon prime"], pattern: /\b(?:amazon\s+)?prime\s+video\b|\bamazon\s+prime\b/i },
  { key: "disney-plus", name: "Disney+", aliases: ["disney plus", "disney+"], pattern: /\bdisney\s+plus\b|\bdisney\s*\+/i },
  { key: "hulu", name: "Hulu", aliases: ["hulu"], pattern: /\bhulu\b/i },
  { key: "crunchyroll", name: "Crunchyroll", aliases: ["crunchyroll"], pattern: /\bcrunchyroll\b/i },
  { key: "apple-tv", name: "Apple TV+", aliases: ["apple tv+", "apple tv plus", "apple tv"], pattern: /\bapple\s+tv(?:\s+plus\b|\s*\+)?/i },
  { key: "max", name: "Max", aliases: ["max", "hbo max"], pattern: /\b(?:hbo\s+)?max\b/i },
  { key: "paramount-plus", name: "Paramount+", aliases: ["paramount+", "paramount plus"], pattern: /\bparamount(?:\s+plus\b|\s*\+)/i },
  { key: "peacock", name: "Peacock", aliases: ["peacock"], pattern: /\bpeacock\b/i },
  { key: "tubi", name: "Tubi", aliases: ["tubi"], pattern: /\btubi\b/i },
  { key: "mubi", name: "MUBI", aliases: ["mubi"], pattern: /\bmubi\b/i },
  { key: "starz", name: "STARZ", aliases: ["starz"], pattern: /\bstarz\b/i },
  { key: "youtube", name: "YouTube", aliases: ["youtube"], pattern: /\byoutube\b/i }
]);

function normalizeProviderName(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function isProviderCollectionQuery(query, provider, intent = {}) {
  let cleaned = String(query || "").toLowerCase();
  if (intent.providerRegionName) {
    const escapedRegion = intent.providerRegionName.toLowerCase().replace(/[+]/g, "\\+");
    cleaned = cleaned.replace(new RegExp("\\bin\\s+(?:the\\s+)?" + escapedRegion + "\\b", "gi"), " ");
  }
  for (const alias of [...(provider.aliases || [])].sort((a, b) => b.length - a.length)) {
    const escaped = alias.replace(/[+]/g, "\\+");
    cleaned = cleaned.replace(new RegExp("(^|[^a-z0-9])" + escaped + "([^a-z0-9]|$)", "gi"), " ");
  }
  cleaned = cleaned.replace(/\b(?:movie|movies|film|films|tv|series|show|shows|available|streaming|watch|on|where|can|i|find|search|me|the|best|top|all|some|please|from|in)\b/gi, " ");
  return !cleaned.replace(/[\s,]+/g, " ").trim();
}

export function parseWatchProviderIntent(query = "") {
  const q = normalizeQuery(query).toLowerCase();
  const provider = WATCH_PROVIDER_HINTS.find(item => item.pattern.test(q));
  if (!provider) return null;

  const intent = parseIntent(q);
  const providerOnly = isProviderCollectionQuery(q, provider, intent);
  const hasStructuredFilters = Boolean(
    intent.genre || intent.year || intent.decade || intent.country ||
    intent.language || intent.runtimeMax || intent.anime
  );
  if (!providerOnly && !hasStructuredFilters) return null;
  return { key: provider.key, name: provider.name, aliases: provider.aliases };
}

export function findWatchProviderId(response = {}, providerIntent = {}) {
  const aliases = new Set((providerIntent.aliases || [providerIntent.name]).map(normalizeProviderName));
  const provider = (response?.results || []).find(item =>
    aliases.has(normalizeProviderName(item.provider_name || item.name))
  );
  const id = provider?.provider_id ?? provider?.id;
  return id == null ? null : String(id);
}

export function isStructuredSearchIntent(intent = {}, query = "") {
  const q = normalizeQuery(query).toLowerCase();
  const typeOnlyQuery = q
    .replace(/\b(?:movie|movies|film|films|tv|series|show|shows)\b/g, " ")
    .replace(/[\s,]+/g, " ")
    .trim();
  return Boolean(
    intent.genre || intent.year || intent.decade || intent.country || intent.language || intent.runtimeMax || intent.anime || intent.provider ||
    (intent.mediaType !== "all" && !typeOnlyQuery)
  );
}

export function buildStructuredSearchParams(intent = {}, type, page = 1, provider = null) {
  if (type !== "movie" && type !== "tv") return null;
  const genreId = intent.genreIds?.[type] ??
    intent.genre?.[type === "movie" ? "movieId" : "tvId"];
  // Never silently broaden a genre that the catalogue cannot filter for this type.
  if (intent.genre && !genreId) return null;

  const params = {
    page: Math.max(1, Math.min(500, Number(page) || 1)),
    sort_by: "popularity.desc",
    include_adult: false
  };
  if (genreId) params.with_genres = String(genreId);
  if (intent.runtimeMax) params["with_runtime.lte"] = String(Math.max(1, Number(intent.runtimeMax)));
  if (intent.year) {
    params[type === "movie" ? "primary_release_year" : "first_air_date_year"] = String(intent.year);
  }
  if (intent.decade) {
    params[type === "movie" ? "primary_release_date.gte" : "first_air_date.gte"] = String(intent.decade) + "-01-01";
    params[type === "movie" ? "primary_release_date.lte" : "first_air_date.lte"] = String(Number(intent.decade) + 9) + "-12-31";
  }
  if (intent.country) params.with_origin_country = String(intent.country);
  if (intent.language) params.with_original_language = String(intent.language);
  if (provider?.id && provider?.region) {
    params.with_watch_providers = String(provider.id);
    params.watch_region = String(provider.region);
    params.with_watch_monetization_types = "flatrate|free|ads";
  }
  if (intent.anime) {
    if (!intent.language) params.with_original_language = "ja";
    if (type === "tv" && !intent.country) params.with_origin_country = "JP";
  }
  return params;
}

export function matchesStructuredSearchIntent(item = {}, intent = {}) {
  const type = item.media_type;
  if (type !== "movie" && type !== "tv") return false;
  if (["movie", "tv"].includes(intent.mediaType) && type !== intent.mediaType) return false;

  const raw = item.raw || item;
  if (intent.country) {
    const countries = [
      ...(Array.isArray(raw.origin_country) ? raw.origin_country : []),
      ...(Array.isArray(raw.production_countries) ? raw.production_countries.map(country => country?.iso_3166_1) : [])
    ].filter(Boolean).map(value => String(value).toUpperCase());
    if (!countries.includes(String(intent.country).toUpperCase())) return false;
  }
  if (intent.decade) {
    const year = Number(String(raw.release_date || raw.first_air_date || item.date || "").slice(0, 4));
    if (!Number.isFinite(year) || year < Number(intent.decade) || year > Number(intent.decade) + 9) return false;
  }
  const genreId = intent.genreIds?.[type] ??
    intent.genre?.[type === "movie" ? "movieId" : "tvId"];
  if (intent.genre && (!genreId || !(raw.genre_ids || item.genre_ids || []).map(Number).includes(Number(genreId)))) {
    return false;
  }
  if (intent.year) {
    const date = String(raw.release_date || raw.first_air_date || item.date || "").slice(0, 4);
    if (date !== String(intent.year)) return false;
  }
  if (intent.language && String(raw.original_language || "") !== String(intent.language)) return false;
  if (intent.runtimeMax) {
    const runtimes = type === "tv"
      ? (Array.isArray(raw.episode_run_time) ? raw.episode_run_time : [])
      : [raw.runtime];
    const known = runtimes.map(Number).filter(value => Number.isFinite(value) && value > 0);
    if (!known.length || !known.some(value => value <= Number(intent.runtimeMax))) return false;
  }
  if (intent.anime && type === "tv" &&
      !(raw.origin_country || []).includes("JP")) return false;
  return true;
}

export function chooseSimilarityTarget(items = [], query = "", preferredType = null) {
  const wanted = normalizeQuery(query).toLowerCase();
  if (!wanted) return null;
  const candidates = (items || [])
    .filter(item => ["movie", "tv"].includes(item?.media_type))
    .filter(item => !["movie", "tv"].includes(preferredType) || item.media_type === preferredType)
    .map((item, index) => {
      const raw = item.raw || {};
      const title = String(item.title || item.name || "").toLowerCase();
      const original = String(raw.original_title || raw.original_name || "").toLowerCase();
      const exact = title === wanted || original === wanted;
      const prefix = title.startsWith(wanted) || original.startsWith(wanted);
      const contains = title.includes(wanted) || original.includes(wanted);
      // Popularity must never turn an unrelated title into a similarity seed.
      const matchScore = exact ? 1000 : prefix ? 500 : contains ? 250 : -Infinity;
      const score = matchScore + Math.min(20, Number(raw.popularity || 0) / 20) - index * 0.01;
      return { item, score };
    })
    .filter(candidate => Number.isFinite(candidate.score))
    .sort((a, b) => b.score - a.score);
  return candidates[0]?.item || null;
}


function normalizePersonName(value = "") {
  return normalizeQuery(value).normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function parsePersonCreditIntent(query = "") {
  const q = normalizeQuery(query);
  const match = q.match(/^(?:(movies?|films?|tv shows?|series|shows?)\s+)?(written and directed by|directed by|written by|created by|produced by|starring|starred by|featuring|with|by)\s+(.+)$/i);
  if (!match) return null;

  const prefix = String(match[1] || "").toLowerCase();
  const directive = String(match[2] || "").toLowerCase();
  const personName = String(match[3] || "").trim().replace(/[?.!,]+$/, "").trim();
  if (!personName || personName.split(/\s+/).length > 6) return null;
  const firstNameToken = personName.split(/\s+/)[0].toLowerCase();
  if (["a", "an", "the", "some", "any", "my", "your", "this", "that", "someone", "something"].includes(firstNameToken)) return null;
  // Ambiguous prepositions should not turn plot phrases such as "movies with a twist" into a person lookup.
  if ((directive === "with" || directive === "by") && !prefix) return null;

  let role = "director";
  if (directive === "written and directed by") role = "director_writer";
  else if (directive === "written by") role = "writer";
  else if (directive === "created by") role = "creator";
  else if (directive === "produced by") role = "producer";
  else if (["starring", "starred by", "featuring", "with"].includes(directive)) role = "actor";

  const mediaType = /^(?:tv shows?|series|shows?)$/.test(prefix)
    ? "tv"
    : /^(?:movies?|films?)$/.test(prefix)
      ? "movie"
      : "all";
  return { personName, role, mediaType, query: q };
}

export function choosePersonSearchResult(results = [], query = "", role = "director") {
  const wanted = normalizePersonName(query);
  if (!wanted) return null;
  const wantedTokens = wanted.split(/\s+/).filter(Boolean);
  const wantedSet = new Set(wantedTokens);
  const preferredDepartments = {
    actor: ["acting"],
    director: ["directing"],
    director_writer: ["directing", "writing"],
    writer: ["writing"],
    creator: ["writing", "directing"],
    producer: ["production"]
  }[role] || [];

  const candidates = (results || [])
    .filter(item => item && item.id != null && item.name && (item.media_type === "person" || (!item.media_type && !item.title && !item.original_title)))
    .map((item, index) => {
      const name = normalizePersonName(item.name);
      const nameTokens = name.split(/\s+/).filter(Boolean);
      const overlap = nameTokens.filter(token => wantedSet.has(token)).length;
      const overlapRatio = wantedTokens.length ? overlap / wantedTokens.length : 0;
      let score = overlapRatio * 100;
      if (name === wanted) score += 1000;
      else if (name.startsWith(wanted)) score += 550;
      else if (name.includes(wanted)) score += 350;
      if (!overlap) score = -Infinity;

      const department = String(item.known_for_department || "").toLowerCase();
      if (preferredDepartments.includes(department)) score += 25;
      return { item, score: score - index * 0.01 };
    })
    .filter(candidate => Number.isFinite(candidate.score) && candidate.score >= 45)
    .sort((a, b) => b.score - a.score);
  return candidates[0]?.item || null;
}

function creditMatchesRole(credit, role) {
  if (role === "actor") return true;
  const job = String(credit.job || "").toLowerCase();
  if (role === "director") return job === "director";
  if (role === "writer") return /\b(writer|screenplay|story|teleplay|author)\b/.test(job);
  if (role === "producer") return /producer/.test(job);
  if (role === "creator") return /creator|created by|developed by/.test(job);
  if (role === "director_writer") return job === "director" || /\b(writer|screenplay|story|teleplay|author)\b/.test(job);
  return false;
}

export function buildPersonCreditResults(details = {}, role = "director", mediaType = "all", page = 1, limit = 12) {
  const credits = details.combined_credits || details;
  const source = role === "actor" ? (credits.cast || []) : (credits.crew || []).filter(item => creditMatchesRole(item, role));
  const eligible = source.filter(item => {
    const type = item.media_type || (item.title ? "movie" : item.name ? "tv" : "");
    return ["movie", "tv"].includes(type) && (mediaType === "all" || type === mediaType);
  });

  const normalized = mergeSearchCatalogueResults([
    normalizeResults(eligible.filter(item => (item.media_type || (item.title ? "movie" : "tv")) === "movie"), "movie"),
    normalizeResults(eligible.filter(item => (item.media_type || (item.title ? "movie" : "tv")) === "tv"), "tv")
  ]).sort((a, b) =>
    Number(b.raw?.popularity || 0) - Number(a.raw?.popularity || 0) ||
    Number(b.vote_average || 0) - Number(a.vote_average || 0) ||
    String(b.year || "").localeCompare(String(a.year || ""))
  );

  const safePage = Math.max(1, Math.min(500, Number(page) || 1));
  const safeLimit = Math.max(1, Math.min(50, Number(limit) || 12));
  return normalized.slice((safePage - 1) * safeLimit, safePage * safeLimit);
}

export async function rankSearchResults(items, query, options = {}) {
  const q = normalizeQuery(query);
  if (!q) return [];

  const intent = getSearchIntent(q);
  const taste = await getTasteProfile().catch(() => ({ genres: {} }));
  const queryTokens = tokens(q.replace(/\b(?:movies?|films?|series|shows?)\b/gi, ""));
  const exact = q.toLowerCase();

  const ranked = items
    .map((item, index) => {
      const title = String(item.title || "").toLowerCase();
      const raw = item.raw || {};
      const originalTitle = String(raw.original_title || raw.original_name || "").toLowerCase();
      let score = Math.max(0, 60 - index);
      if (title === exact || originalTitle === exact) score += 120;
      else if (title.startsWith(exact) || originalTitle.startsWith(exact)) score += 70;
      else if (title.includes(exact) || originalTitle.includes(exact)) score += 35;
      score += Math.max(tokenOverlap(queryTokens, item.title), tokenOverlap(queryTokens, originalTitle)) * 18;
      if (intent.type && item.media_type === intent.type) score += 24;
      if (intent.genres.some(id => (raw.genre_ids || []).includes(id))) score += 28;
      const tasteGenres = Object.keys(taste.genres || {});
      const matchedTaste = (raw.genre_ids || []).filter(id => tasteGenres.includes(String(id))).length;
      score += Math.min(24, matchedTaste * 8);
      score += Math.min(12, Number(raw.popularity || 0) / 20);
      if (item.media_type === "person" && intent.people) score += 20;
      return { item, score };
    })
    .sort((a, b) => b.score - a.score)
    .map(entry => entry.item);

  return ranked.slice(0, Number(options.limit || 8));
}

async function searchIntelligentlyRaw(query, options = {}) {
  const q = normalizeQuery(query);
  if (!q) return { items: [], intent: getSearchIntent(""), recent: getRecentSearches() };
  const page = Math.max(1, Math.min(500, Number(options.page || 1)));
  const searchIntent = getSearchIntent(q);
  const parsed = parseIntent(q);
  const personIntent = parsePersonCreditIntent(q);
  const providerMention = !personIntent && !searchIntent.similarity
    ? WATCH_PROVIDER_HINTS.find(item => item.pattern.test(q))
    : null;
  const providerIntent = providerMention ? parseWatchProviderIntent(q) : null;
  const titleSearchQuery = !providerIntent && parsed.titleQuery ? parsed.titleQuery : q;
  let providerRegion = "";
  let providerIds = { movie: null, tv: null };
  let providerTarget = null;
  let providerUnsupportedNote = "";

  if (providerIntent) {
    providerRegion = parsed.providerRegion || getProviderCountry();
    providerTarget = { name: providerIntent.name, region: providerRegion };
    const [movieProviders, tvProviders] = await Promise.allSettled([
      tmdbApi.movieWatchProviders(providerRegion),
      tmdbApi.tvWatchProviders(providerRegion)
    ]);
    providerIds = {
      movie: movieProviders.status === "fulfilled" ? findWatchProviderId(movieProviders.value, providerIntent) : null,
      tv: tvProviders.status === "fulfilled" ? findWatchProviderId(tvProviders.value, providerIntent) : null
    };
    const providerStatuses = { movie: movieProviders.status, tv: tvProviders.status };
    const requestedTypes = ["movie", "tv"].filter(type => parsed.mediaType === "all" || parsed.mediaType === type);
    if (!requestedTypes.some(type => providerIds[type])) {
      providerUnsupportedNote = "TMDB could not verify " + providerIntent.name + " availability for the requested media type in " + providerRegion + ". Try another provider region or search the title directly.";
      return {
        items: [],
        intent: {
          ...searchIntent,
          filters: {
            ...parsed,
            unsupported: [...new Set([...(parsed.unsupported || []).filter(note => note !== "Streaming availability varies by region and needs a separate provider check."), providerUnsupportedNote])]
          },
          structured: true,
          providerTarget
        },
        recent: getRecentSearches()
      };
    } else if (requestedTypes.some(type => providerStatuses[type] === "rejected")) {
      providerUnsupportedNote = "TMDB could not verify " + providerIntent.name + " availability for all requested media types in " + providerRegion + "; results may be incomplete.";
    }
  }

  if (personIntent) {
    let personResponse;
    try {
      personResponse = await tmdbApi.searchPeople(personIntent.personName, 1);
    } catch {
      const fallbackItems = await searchContent(q, page);
      let ranked = fallbackItems;
      try { ranked = await rankSearchResults(fallbackItems, q, options); }
      catch { ranked = fallbackItems.slice(0, Number(options.limit || 8)); }
      const note = "Person-credit search is temporarily unavailable; showing text-search matches instead.";
      return {
        items: ranked,
        intent: { ...searchIntent, filters: { ...parsed, unsupported: [...(parsed.unsupported || []), note] }, structured: false },
        recent: getRecentSearches()
      };
    }

    const person = choosePersonSearchResult(personResponse?.results || [], personIntent.personName, personIntent.role);
    if (person) {
      try {
        const details = await tmdbApi.personDetails(person.id);
        const items = buildPersonCreditResults(
          details,
          personIntent.role,
          personIntent.mediaType === "all" ? parsed.mediaType : personIntent.mediaType,
          page,
          options.limit || 8
        );
        return {
          items,
          intent: {
            ...searchIntent,
            filters: parsed,
            structured: false,
            personTarget: { id: String(person.id), name: person.name, role: personIntent.role, mediaType: personIntent.mediaType }
          },
          recent: getRecentSearches()
        };
      } catch {
        const fallbackItems = await searchContent(personIntent.personName, page);
        let ranked = fallbackItems;
        try { ranked = await rankSearchResults(fallbackItems, personIntent.personName, options); }
        catch { ranked = fallbackItems.slice(0, Number(options.limit || 8)); }
        const note = "The person's filmography could not be loaded; showing text matches for their name instead.";
        return {
          items: ranked,
          intent: { ...searchIntent, filters: { ...parsed, unsupported: [...(parsed.unsupported || []), note] }, structured: false },
          recent: getRecentSearches()
        };
      }
    }

    const fallbackItems = await searchContent(personIntent.personName, page);
    let ranked = fallbackItems;
    try { ranked = await rankSearchResults(fallbackItems, personIntent.personName, options); }
    catch { ranked = fallbackItems.slice(0, Number(options.limit || 8)); }
    const note = "Vivid could not confidently identify that person, so these are text matches for the name.";
    return {
      items: ranked,
      intent: { ...searchIntent, filters: { ...parsed, unsupported: [...(parsed.unsupported || []), note] }, structured: false },
      recent: getRecentSearches()
    };
  }

  // Similarity is a different intent from searching for a title that literally
  // contains the words "like" or "similar". Resolve the reference title first,
  // then use the catalogue's similarity index.
  if (searchIntent.similarity) {
    const [targetResponse, fallbackResponse] = await Promise.allSettled([
      searchContent(searchIntent.similarity, 1),
      searchContent(q, page)
    ]);
    const targetItems = targetResponse.status === "fulfilled" ? targetResponse.value : [];
    const target = chooseSimilarityTarget(targetItems, searchIntent.similarity, searchIntent.type);
    let similarityRequestSucceeded = false;
    if (target) {
      try {
        const response = target.media_type === "tv"
          ? await tmdbApi.tvSimilar(target.id, page)
          : await tmdbApi.movieSimilar(target.id, page);
        similarityRequestSucceeded = true;
        const similarItems = normalizeResults(response?.results || [], target.media_type)
          .filter(item => item.id !== target.id);
        if (similarItems.length) {
          return {
            items: similarItems.slice(0, Number(options.limit || 8)),
            intent: {
              ...searchIntent,
              filters: parsed,
              structured: false,
              similarityTarget: { id: target.id, title: target.title || target.name || "", media_type: target.media_type }
            },
            recent: getRecentSearches()
          };
        }
      } catch {
        // Fall through to the regular text-search results if similarity is unavailable.
      }
    }
    if (fallbackResponse.status === "fulfilled") {
      let ranked = fallbackResponse.value;
      try { ranked = await rankSearchResults(ranked, q, options); }
      catch { ranked = ranked.slice(0, Number(options.limit || 8)); }
      return { items: ranked, intent: { ...searchIntent, filters: parsed, structured: false }, recent: getRecentSearches() };
    }
    if (similarityRequestSucceeded) {
      return {
        items: [],
        intent: {
          ...searchIntent,
          filters: parsed,
          structured: false,
          ...(target ? { similarityTarget: { id: target.id, title: target.title || target.name || "", media_type: target.media_type } } : {})
        },
        recent: getRecentSearches()
      };
    }
    if (targetResponse.status === "rejected") throw targetResponse.reason;
    throw fallbackResponse.reason || new Error("Catalogue search is temporarily unavailable.");
  }

  const structuredIntent = providerIntent ? { ...parsed, provider: providerIntent } : parsed;
  const structured = isStructuredSearchIntent(structuredIntent, q);
  const calls = [searchContent(titleSearchQuery, page)];

  if (structured) {
    const types = ["movie", "tv"].filter(type =>
      (parsed.mediaType === "all" || parsed.mediaType === type) &&
      (!providerIntent || providerIds[type])
    );
    for (const type of types) {
      const provider = providerIntent ? { id: providerIds[type], region: providerRegion } : null;
      const params = buildStructuredSearchParams(parsed, type, page, provider);
      if (!params) continue;
      calls.push((type === "tv" ? tmdbApi.discoverTv(params) : tmdbApi.discoverMovies(params))
        .then(response => normalizeResults(response?.results || [], type)));
    }
  }

  const adultSearchCallIndex = options.includeAdult === true && isExplicitSexualSearchIntent(q)
    ? calls.push(tmdbApi.searchMulti(q, page, true).then(response => {
        const adultResults = (response?.results || []).filter(item => item?.adult === true && ["movie", "tv"].includes(item.media_type));
        return mergeSearchCatalogueResults([
          normalizeResults(adultResults.filter(item => item.media_type === "movie"), "movie"),
          normalizeResults(adultResults.filter(item => item.media_type === "tv"), "tv")
        ]);
      })) - 1
    : -1;
  const responses = await Promise.allSettled(calls);
  const successful = responses.filter(result => result.status === "fulfilled");
  if (!successful.length) {
    throw responses.find(result => result.status === "rejected")?.reason ||
      new Error("Catalogue search is temporarily unavailable.");
  }

  const textItems = responses[0]?.status === "fulfilled" ? responses[0].value : [];
  const adultSearchItems = adultSearchCallIndex >= 0 && responses[adultSearchCallIndex]?.status === "fulfilled"
    ? responses[adultSearchCallIndex].value
    : [];
  const providerDiscoveryResponses = responses.slice(1).filter((_, index) => index + 1 !== adultSearchCallIndex);
  if (providerIntent && providerDiscoveryResponses.some(result => result.status === "rejected")) {
    const note = "TMDB could not complete every provider-filtered catalogue request for " + providerIntent.name + " in " + providerRegion + "; results may be incomplete.";
    providerUnsupportedNote = providerUnsupportedNote ? providerUnsupportedNote + " " + note : note;
  }
  const discovered = providerDiscoveryResponses.flatMap(result =>
    result.status === "fulfilled" ? result.value : []
  );
  const relevantTextItems = structured
    ? providerIntent ? [] : textItems.filter(item => matchesStructuredSearchIntent(item, parsed))
    : textItems;
  // Structured discovery is the primary source for filter queries. Text search
  // supplements it only when the returned metadata verifies the requested filters.
  const items = structured
    ? mergeSearchCatalogueResults([discovered, relevantTextItems, adultSearchItems])
    : mergeSearchCatalogueResults([textItems, adultSearchItems]);

  let ranked = items;
  try {
    ranked = await rankSearchResults(items, titleSearchQuery, options);
  } catch {
    ranked = items.slice(0, Number(options.limit || 8));
  }
  if (adultSearchItems.length) {
    const adultKeys = new Set(adultSearchItems.map(item => String(item.media_type) + ":" + String(item.id)));
    const adultFirst = adultSearchItems.filter(isExplicitlyAdultTitle);
    ranked = [...adultFirst, ...ranked.filter(item => !adultKeys.has(String(item.media_type) + ":" + String(item.id)))]
      .slice(0, Number(options.limit || 8));
  }
  const filters = providerIntent
    ? {
        ...parsed,
        unsupported: [
          ...(parsed.unsupported || []).filter(note => note !== "Streaming availability varies by region and needs a separate provider check."),
          ...(providerUnsupportedNote ? [providerUnsupportedNote] : [])
        ]
      }
    : parsed;
  return {
    items: ranked,
    intent: {
      ...searchIntent,
      filters,
      structured,
      ...(providerTarget ? { providerTarget } : {})
    },
    recent: getRecentSearches()
  };
}


export async function searchIntelligently(query, options = {}) {
  const result = await searchIntelligentlyRaw(query, options);
  return { ...result, items: await filterAllowedTitles(result.items || []) };
}
