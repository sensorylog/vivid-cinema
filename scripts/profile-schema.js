export const PROFILE_SCHEMA_VERSION = 1;
export const MOVIE_RATING_LIMITS = Object.freeze(["G","PG","PG-13","R","NC-17"]);
export const TV_RATING_LIMITS = Object.freeze(["TV-Y","TV-Y7","TV-G","TV-PG","TV-14","TV-MA"]);
export const DEFAULT_KIDS_BLOCKED_GENRES = Object.freeze([27,53,80,10752]);
export const KIDS_AGE_BANDS = Object.freeze({
  little: Object.freeze({ label: "Little Kids · 0–5", movieRatingLimit: "G", tvRatingLimit: "TV-Y", searchEnabled: false }),
  younger: Object.freeze({ label: "Younger Kids · 6–8", movieRatingLimit: "PG", tvRatingLimit: "TV-Y7", searchEnabled: true }),
  older: Object.freeze({ label: "Older Kids · 9–12", movieRatingLimit: "PG", tvRatingLimit: "TV-PG", searchEnabled: true }),
  teens: Object.freeze({ label: "Teens · 13–17", movieRatingLimit: "PG-13", tvRatingLimit: "TV-14", searchEnabled: true })
});
export const OWNER_PROFILE_ID = "owner";
export const MAX_PROFILES = 5;
export const MAX_AVATAR_DATA_LENGTH = 180000;
export const PROFILE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const PROFILE_DATA_COLLECTIONS = Object.freeze(["favorites","watchLater","history","completed","progress","libraryTombstones","feedback","events","taste","animePreferences","achievements"]);

export const PROFILE_AVATARS = Object.freeze([
  Object.freeze({ id: "aurora", label: "The Visionary", archetype: "Visionary", personality: "Sees possibility everywhere", visual: "Silver swept hair, thoughtful eyes, midnight-blue tailored jacket" }),
  Object.freeze({ id: "ember", label: "The Firestarter", archetype: "Firestarter", personality: "Bold energy, brave first moves", visual: "Deep umber skin, close curls, copper jacket, confident grin" }),
  Object.freeze({ id: "nebula", label: "The Dreamer", archetype: "Dreamer", personality: "Quiet imagination, big inner worlds", visual: "Warm ivory skin, long dark waves, teal scarf, soft gaze" }),
  Object.freeze({ id: "eclipse", label: "The Strategist", archetype: "Strategist", personality: "Calm focus, always three steps ahead", visual: "Golden brown skin, sculpted dark hair, graphite collar, precise expression" }),
  Object.freeze({ id: "nova", label: "The Trailblazer", archetype: "Trailblazer", personality: "Curiosity that never sits still", visual: "Freckled fair skin, copper curls, ochre jacket, bright eyes" }),
  Object.freeze({ id: "prism", label: "The Artist", archetype: "Artist", personality: "Finds beauty in unexpected places", visual: "Rich brown skin, long textured braids, violet collar, expressive smile" }),
  Object.freeze({ id: "orbit", label: "The Explorer", archetype: "Explorer", personality: "Always ready for the next horizon", visual: "Medium tan skin, wind-tossed dark hair, cobalt jacket, adventurous grin" }),
  Object.freeze({ id: "titan", label: "The Guardian", archetype: "Guardian", personality: "Reliable, grounded, quietly strong", visual: "Deep brown skin, shaved head, forest-green jacket, steady gaze" }),
  Object.freeze({ id: "ripple", label: "The Peacemaker", archetype: "Peacemaker", personality: "Brings balance to every room", visual: "Light olive skin, soft auburn bob, sea-glass jacket, gentle smile" }),
  Object.freeze({ id: "halo", label: "The Optimist", archetype: "Optimist", personality: "Makes every ordinary day brighter", visual: "Warm brown skin, golden curls, coral jacket, radiant smile" }),
  Object.freeze({ id: "flux", label: "The Inventor", archetype: "Inventor", personality: "Curious hands, inventive mind", visual: "Pale skin, short teal-tinted hair, round glasses, utility jacket" }),
  Object.freeze({ id: "onyx", label: "The Minimalist", archetype: "Minimalist", personality: "Understated, observant, intentional", visual: "Dark skin, neat low fade, monochrome high collar, composed look" }),
  Object.freeze({ id: "solstice", label: "The Storyteller", archetype: "Storyteller", personality: "Turns little moments into big stories", visual: "Medium brown skin, curly shoulder-length hair, amber scarf, warm smile" }),
  Object.freeze({ id: "comet", label: "The Challenger", archetype: "Challenger", personality: "Loves a worthy challenge", visual: "Light skin, swept-back black hair, sporty crimson jacket, determined look" }),
  Object.freeze({ id: "vortex", label: "The Maverick", archetype: "Maverick", personality: "Independent thinking, original moves", visual: "Tan skin, asymmetrical dark cut, silver ear cuff, plum jacket" }),
  Object.freeze({ id: "lumen", label: "The Sage", archetype: "Sage", personality: "Thoughtful perspective, generous wisdom", visual: "Rich umber skin, silver locs, subtle glasses, indigo jacket" })
]);
export const PROFILE_AVATAR_IDS = new Set(PROFILE_AVATARS.map(avatar => avatar.id));

export function normalizeProfileId(value) {
  const id = String(value || "").trim();
  if (!PROFILE_ID_PATTERN.test(id)) throw new TypeError("A valid profile ID is required.");
  return id;
}

export function normalizeProfileName(value, fallback = "Vivid Profile") {
  const name = typeof value === "string"
    ? Array.from(value).filter(character => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127;
    }).join("").trim().slice(0, 48)
    : "";
  return name || fallback;
}

export function normalizeAvatarUrl(value) {
  if (typeof value !== "string" || !value.trim().toLowerCase().startsWith("https://")) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return "";
    return url.href.slice(0, 2048);
  } catch {
    return "";
  }
}

export function normalizeAvatarData(value) {
  const prefix = "data:image/webp;base64,";
  if (typeof value !== "string" || !value.startsWith(prefix) || value.length > MAX_AVATAR_DATA_LENGTH) return "";
  const payload = value.slice(prefix.length);
  return payload.length > 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(payload) ? value : "";
}

export function normalizeProfile(profileId, data = {}) {
  const id = normalizeProfileId(profileId);
  const isKids = id !== OWNER_PROFILE_ID && data.isKids === true;
  const kidsAgeBand = isKids && Object.hasOwn(KIDS_AGE_BANDS, data.kidsAgeBand) ? data.kidsAgeBand : (isKids ? "older" : "");
  const kidsPreset = KIDS_AGE_BANDS[kidsAgeBand] || KIDS_AGE_BANDS.younger;
  return {
    id,
    name: normalizeProfileName(data.name, id === OWNER_PROFILE_ID ? "Main Profile" : "Vivid Profile"),
    avatarId: PROFILE_AVATAR_IDS.has(String(data.avatarId || "")) ? String(data.avatarId) : "aurora",
    avatarUrl: normalizeAvatarUrl(data.avatarUrl),
    avatarData: normalizeAvatarData(data.avatarData),
    avatarSource: ["auto","google","collection","upload"].includes(data.avatarSource) ? data.avatarSource : (data.avatarData ? "upload" : data.avatarUrl ? "google" : id === OWNER_PROFILE_ID ? "auto" : "collection"),
    isKids,
    maturityLevel: isKids ? "kids" : "adult",
    kidsAgeBand: kidsAgeBand,
    kidsSearchEnabled: isKids ? (data.kidsSearchEnabled == null ? (KIDS_AGE_BANDS[data.kidsAgeBand]?.searchEnabled ?? true) : data.kidsSearchEnabled === true) : true,
    kidsAutoplayEnabled: isKids ? data.kidsAutoplayEnabled === true : true,
    movieRatingLimit: MOVIE_RATING_LIMITS.includes(data.movieRatingLimit) ? data.movieRatingLimit : (isKids ? kidsPreset.movieRatingLimit : "NC-17"),
    tvRatingLimit: TV_RATING_LIMITS.includes(data.tvRatingLimit) ? data.tvRatingLimit : (isKids ? kidsPreset.tvRatingLimit : "TV-MA"),
    blockedGenreIds: [...new Set((Array.isArray(data.blockedGenreIds) ? data.blockedGenreIds : (isKids ? DEFAULT_KIDS_BLOCKED_GENRES : [])).map(Number).filter(id => Number.isInteger(id) && id > 0 && id < 100000))].slice(0,30),
    blockedTitles: [...new Set((Array.isArray(data.blockedTitles) ? data.blockedTitles : []).map(value => String(value || "").trim().toLowerCase()).filter(value => /^(movie|tv):[1-9][0-9]{0,11}$/.test(value)))].slice(0,100),
    allowUnrated: isKids ? false : data.allowUnrated !== false,
    isOwner: id === OWNER_PROFILE_ID,
    schemaVersion: PROFILE_SCHEMA_VERSION
  };
}