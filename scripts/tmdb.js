import { VIVID_CONFIG } from "./config.js";

const { tmdbBaseUrl, tmdbApiKey, language } = VIVID_CONFIG.api;
const cache = new Map();
const inFlight = new Map();
const SESSION_CACHE_PREFIX = "vivid:tmdb:";
const SESSION_CACHE_TTL_MS = 5 * 60 * 1000;
const SESSION_CACHE_MAX_BYTES = 180000;
const MEMORY_CACHE_MAX_ENTRIES = 80;

function buildUrl(path, params = {}) {
  const cleanParams = Object.fromEntries(
    Object.entries({ api_key: tmdbApiKey, language, ...params })
      .filter(([, value]) => value !== undefined && value !== null && value !== "")
  );
  return tmdbBaseUrl + "/" + path.replace(/^\/+/, "") + "?" +
    new URLSearchParams(cleanParams).toString();
}

function isTransientTmdbError(error){
  const status=Number(error?.status||0);
  return !status || status===408 || status===425 || status===429 || status>=500 || error?.code==="TMDB_TIMEOUT";
}

function retryDelay(error,attempt){
  const retryAfter=Number(error?.retryAfterMs||0);
  return Math.min(1500,Math.max(retryAfter,220*(2**attempt)));
}

async function fetchTmdbWithRetry(url,timeoutMs){
  let lastError;
  const deadline=Date.now()+timeoutMs+1200;
  for(let attempt=0;attempt<3;attempt++){
    const remaining=deadline-Date.now();
    if(remaining<=0)throw lastError||new Error("TMDB request timed out");
    const attemptTimeout=Math.max(1000,Math.min(timeoutMs,remaining));
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),attemptTimeout);
    try{
      const response=await fetch(url,{signal:controller.signal,cache: "default",headers:{Accept:"application/json"}});
      if(!response.ok){
        const error=new Error("TMDB request failed: "+response.status);
        error.status=response.status;
        const retryAfter=response.headers?.get?.("Retry-After");
        if(retryAfter){
          const seconds=Number(retryAfter);
          const dateDelay=Date.parse(retryAfter)-Date.now();
          error.retryAfterMs=Math.max(0,Number.isFinite(seconds)?seconds*1000:(Number.isFinite(dateDelay)?dateDelay:0));
        }
        throw error;
      }
      return await response.json();
    }catch(error){
      lastError=error;
      if(error?.name==="AbortError"){
        lastError=new Error("TMDB request timed out");
        lastError.code="TMDB_TIMEOUT";
      }
      if(attempt>=2||Date.now()>=deadline||!isTransientTmdbError(lastError))throw lastError;
      await new Promise(resolve=>setTimeout(resolve,Math.min(retryDelay(lastError,attempt),Math.max(0,deadline-Date.now()))));
    }finally{
      clearTimeout(timeout);
    }
  }
  throw lastError||new Error("TMDB request failed");
}

export async function tmdb(path, params = {}, options = {}) {
  const url=buildUrl(path,params);
  const useCache=options.cache!==false;
  const timeoutMs=Math.max(1000,Number(options.timeoutMs??10000)||10000);
  let staleEntry=cache.get(url)||null;
  if(staleEntry&&Date.now()-Number(staleEntry.t||0)<SESSION_CACHE_TTL_MS)return staleEntry.data;
  if(useCache){
    try{
      const raw=sessionStorage.getItem(SESSION_CACHE_PREFIX+url);
      if(raw){
        const entry=JSON.parse(raw);
        if(entry&&entry.data&&Number.isFinite(Number(entry.t))){
          staleEntry=entry;
          if(Date.now()-Number(entry.t)<SESSION_CACHE_TTL_MS){
            cache.set(url,entry);
            trimMemoryCache();
            return entry.data;
          }
        }
      }
    }catch{}
  }
  if(useCache&&inFlight.has(url))return inFlight.get(url);
  const request=(async()=>{
    try{
      const data=await fetchTmdbWithRetry(url,timeoutMs);
      if(useCache){
        const entry={t:Date.now(),data};
        cache.set(url,entry);
        trimMemoryCache();
        try{
          const serialized=JSON.stringify(entry);
          if(serialized.length<=SESSION_CACHE_MAX_BYTES)sessionStorage.setItem(SESSION_CACHE_PREFIX+url,serialized);
        }catch{}
      }
      return data;
    }catch(error){
      // A temporary outage must not turn a previously loaded catalogue or
      // title page into a blank screen. Only transient failures may use stale
      // data; auth, validation and not-found responses remain visible errors.
      if(useCache&&staleEntry?.data&&isTransientTmdbError(error)){
        cache.set(url,staleEntry);
        trimMemoryCache();
        return staleEntry.data;
      }
      throw error;
    }
  })();
  if(useCache)inFlight.set(url,request);
  try{return await request;}
  finally{if(inFlight.get(url)===request)inFlight.delete(url);}
}
export const tmdbApi = Object.freeze({
  popularMovies: (page = 1) => tmdb("movie/popular", { page }),
  topRatedMovies: (page = 1) => tmdb("movie/top_rated", { page }),
  upcomingMovies: (page = 1) => tmdb("movie/upcoming", { page }),
  futureMovies: (page = 1, from = "", to = "") => tmdb("discover/movie", { page, sort_by: "primary_release_date.asc", "primary_release_date.gte": from || undefined, "primary_release_date.lte": to || undefined, with_release_type: "2|3|4|5|6" }),
  futureTv: (page = 1, from = "", to = "") => tmdb("discover/tv", { page, sort_by: "first_air_date.asc", "first_air_date.gte": from || undefined, "first_air_date.lte": to || undefined }),
  newMovies: (page = 1, from = "", to = "") => tmdb("discover/movie", { page, sort_by: "popularity.desc", "primary_release_date.gte": from || undefined, "primary_release_date.lte": to || undefined, with_release_type: "2|3|4|5|6" }),
  newTv: (page = 1, from = "", to = "") => tmdb("discover/tv", { page, sort_by: "popularity.desc", "first_air_date.gte": from || undefined, "first_air_date.lte": to || undefined }),
  nowPlayingMovies: (page = 1) => tmdb("movie/now_playing", { page }),
  popularTv: (page = 1) => tmdb("tv/popular", { page }),
  topRatedTv: (page = 1) => tmdb("tv/top_rated", { page }),
  airingTodayTv: (page = 1) => tmdb("tv/airing_today", { page }),
  trending: (mediaType = "all", timeWindow = "week", page = 1, options = {}) => tmdb("trending/" + mediaType + "/" + timeWindow, { page }, options),
  searchMovies: (query, page = 1) => tmdb("search/movie", { query, page }),
  searchTv: (query, page = 1) => tmdb("search/tv", { query, page }),
  searchMulti: (query, page = 1, includeAdult = false) => tmdb("search/multi", { query, page, include_adult: includeAdult === true }),
  searchPeople: (query, page = 1) => tmdb("search/person", { query, page }),
  searchKeywords: (query, page = 1) => tmdb("search/keyword", { query, page }),
  discoverMovies: (params = {}) => tmdb("discover/movie", params),
  discoverTv: (params = {}) => tmdb("discover/tv", params),
  discoverMoviesByRuntime: (params = {}) => tmdb("discover/movie", params),
  discoverTvByRuntime: (params = {}) => tmdb("discover/tv", params),
  movieWatchProviders: (region = "") => tmdb("watch/providers/movie", { watch_region: region || undefined }),
  tvWatchProviders: (region = "") => tmdb("watch/providers/tv", { watch_region: region || undefined }),
  countries: () => tmdb("configuration/countries", {}, { timeoutMs: 12000 }),
  languages: () => tmdb("configuration/languages", {}, { timeoutMs: 12000 }),
  movieCertifications: () => tmdb("certification/movie/list", {}, { timeoutMs: 12000 }),
  tvCertifications: () => tmdb("certification/tv/list", {}, { timeoutMs: 12000 }),
  movieDetailsBasic: (id) => tmdb("movie/" + encodeURIComponent(id)),
  movieAlternativeTitles: (id) => tmdb("movie/" + encodeURIComponent(id) + "/alternative_titles"),
  movieReleaseDates: (id) => tmdb("movie/" + encodeURIComponent(id) + "/release_dates"),
  movieVideos: (id) => tmdb("movie/" + encodeURIComponent(id) + "/videos", { include_video_language: "en-US,null" }),
  movieDetails: (id) => tmdb("movie/" + encodeURIComponent(id), { append_to_response: "credits,videos,similar,watch/providers,recommendations,external_ids" }),
  movieImages: (id) => tmdb("movie/" + encodeURIComponent(id) + "/images"),
  movieCredits: (id) => tmdb("movie/" + encodeURIComponent(id) + "/credits"),
  tvDetailsBasic: (id) => tmdb("tv/" + encodeURIComponent(id)),
  tvAlternativeTitles: (id) => tmdb("tv/" + encodeURIComponent(id) + "/alternative_titles"),
  movieWatchProvidersById: (id) => tmdb("movie/" + encodeURIComponent(id) + "/watch/providers"),
  tvWatchProvidersById: (id) => tmdb("tv/" + encodeURIComponent(id) + "/watch/providers"),
  tvVideos: (id) => tmdb("tv/" + encodeURIComponent(id) + "/videos", { include_video_language: "en-US,null" }),
  tvContentRatings: (id) => tmdb("tv/" + encodeURIComponent(id) + "/content_ratings"),
  tvDetails: (id) => tmdb("tv/" + encodeURIComponent(id), { append_to_response: "credits,videos,watch/providers,recommendations,external_ids" }),
  tvImages: (id) => tmdb("tv/" + encodeURIComponent(id) + "/images"),
  tvCredits: (id) => tmdb("tv/" + encodeURIComponent(id) + "/credits"),
  tvSeason: (id, season) => tmdb("tv/" + encodeURIComponent(id) + "/season/" + encodeURIComponent(season), { append_to_response: "credits,videos" }),
  movieGenres: () => tmdb("genre/movie/list"),
  tvGenres: () => tmdb("genre/tv/list"),
  movieSimilar: (id, page = 1) => tmdb("movie/" + encodeURIComponent(id) + "/similar", { page }),
  tvSimilar: (id, page = 1) => tmdb("tv/" + encodeURIComponent(id) + "/similar", { page }),
  movieRecommendations: (id, page = 1) => tmdb("movie/" + encodeURIComponent(id) + "/recommendations", { page }),
  tvRecommendations: (id, page = 1) => tmdb("tv/" + encodeURIComponent(id) + "/recommendations", { page }),
  personDetails: (id) => tmdb("person/" + encodeURIComponent(id), { append_to_response: "combined_credits,external_ids,images" })
});

function trimMemoryCache() {
  while (cache.size > MEMORY_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export function clearTmdbCache() { cache.clear(); }
