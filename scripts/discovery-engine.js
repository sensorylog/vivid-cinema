const STOP = new Set(("a an the and or but to of in on at by for from with about into over after before during when where which who that this these those there their they them his her its our your you i me my we he she it is are was were be been being has have had do does did can could would should will might must as if then than movie movies film films show series title remember remembered watched watch saw seen one something someone thing kind sort like really find looking trying what whats name called forgot forget").split(" "));
const CONCEPTS = [
  ["time loop", /\b(?:time loop|same day repeats?|repeats? the same day|reliv\w* the same day|day starts? over)\b/i],
  ["time travel", /\b(?:time travel|travels? back in time|goes? back in time|future self)\b/i],
  ["body swap", /\b(?:body swap|swap(?:s|ped)? bodies|switch(?:es|ed)? bodies)\b/i],
  ["memory loss", /\b(?:memory loss|amnesia|loses? (?:his|her|their )?memory|wakes? up with no memory)\b/i],
  ["parallel world", /\b(?:parallel universe|alternate reality|another dimension|multiverse)\b/i],
  ["haunting", /\b(?:haunted|ghosts?|haunting|possessed|evil spirit)\b/i],
  ["alien encounter", /\b(?:alien invasion|aliens? attack|extraterrestrial|from another planet)\b/i],
  ["murder investigation", /\b(?:serial killer|murder mystery|detective investigates?|solves? a murder)\b/i],
  ["survival", /\b(?:stranded|shipwrecked|fight to survive|survival game|last survivor)\b/i],
  ["heist", /\b(?:heist|bank robbery|robbery crew|steals? a (?:diamond|jewel|fortune|painting))\b/i],
  ["simulation", /\b(?:simulation|virtual reality|world is not real|trapped in (?:a|the) game)\b/i],
  ["secret identity", /\b(?:secret identity|mistaken identity|undercover|pretends? to be someone else)\b/i]
];
const GROUPS = [
  { key: "setting", label: "setting", weight: 1.15, pattern: /\b(?:in|inside|on|aboard|under) (?:a |an |the )?(space station|spaceship|island|desert|jungle|forest|school|hospital|prison|submarine|ship|small town|village|city|hotel|haunted house|castle|future|past)\b/gi },
  { key: "object", label: "distinctive object", weight: 1.35, pattern: /\b(?:magic |cursed |mysterious )?(remote control|remote|watch|mirror|camera|mask|key|letter|tape|book|doll|phone|machine|device|ring|necklace|painting|map)\b/gi },
  { key: "role", label: "character or role", weight: 1.05, pattern: /\b(?:detective|police officer|cop|teacher|doctor|nurse|astronaut|scientist|journalist|student|soldier|prince|princess|king|queen|orphan|single mother|single father)\b/gi },
  { key: "relationship", label: "character relationship", weight: 0.9, pattern: /\b(?:brother|sister|twin|best friend|husband|wife|daughter|son|father|mother|grandfather|grandmother)\b/gi },
  { key: "action", label: "story event", weight: 1, pattern: /\b(?:discovers?|finds?|inherits?|steals?|escapes?|hides?|rescues?|saves?|protects?|returns?|wakes? up|gets? trapped|is chased|is framed|falls? in love|disappears?|vanishes?|replaces?|switches?)\b/gi }
];
function normalize(value) {
  return String(value || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}
function tokens(value) {
  return normalize(value).split(/\s+/).filter(word => word.length > 2 && !STOP.has(word));
}
function unique(values) {
  return [...new Set(values.map(value => String(value || "").trim().toLowerCase()).filter(Boolean))];
}
export function extractStructuredRecallClues(input = "") {
  const text = String(input || "").trim().slice(0, 2400);
  const normalized = normalize(text);
  const clues = [];
  for (const [label, pattern] of CONCEPTS) {
    if (pattern.test(text)) clues.push({ type: "story_device", label, phrase: label, weight: 1.5 });
    pattern.lastIndex = 0;
  }
  for (const group of GROUPS) {
    group.pattern.lastIndex = 0;
    for (const match of text.matchAll(group.pattern)) {
      const phrase = normalize(["setting", "object"].includes(group.key) ? match[1] : match[0]);
      if (phrase) clues.push({ type: group.key, label: group.label, phrase, weight: group.weight });
    }
  }
  const era = text.match(/\b(?:in the )?(19[0-9]0s|20[0-2]0s|(?:19|20)\d{2})\b/i);
  if (era) clues.push({ type: "era", label: "release era", phrase: era[0], weight: 1.1 });
  const language = text.match(/\b(english|korean|japanese|french|spanish|hindi|chinese|german|italian|thai|arabic|turkish)\b/i);
  if (language) clues.push({ type: "language", label: "language", phrase: language[1].toLowerCase(), weight: 0.8 });
  const mediaType = /\b(?:series|tv show|television show|episodes)\b/i.test(text) ? "tv" :
    /\b(?:movie|film)\b/i.test(text) ? "movie" : "all";
  const seen = new Set();
  const distinct = clues.filter(clue => {
    const key = clue.type + ":" + clue.phrase;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 18);
  const wordsOnly = tokens(normalized);
  const phraseCandidates = [];
  for (const size of [3, 2]) {
    for (let i = 0; i <= wordsOnly.length - size; i++) {
      const phrase = wordsOnly.slice(i, i + size).join(" ");
      if (phrase.length >= 8 && !phraseCandidates.includes(phrase)) phraseCandidates.push(phrase);
    }
  }
  return {
    mediaType,
    clues: distinct,
    phrases: unique([...distinct.map(clue => clue.phrase), ...phraseCandidates]).slice(0, 20),
    hasSpecificEvidence: distinct.length > 0
  };
}
function candidateText(item) {
  const raw = item?.raw || {};
  const genres = Array.isArray(item?.genres) ? item.genres.map(g => typeof g === "string" ? g : g?.name).join(" ") : "";
  const keywords = Array.isArray(item?.keywords) ? item.keywords.map(k => typeof k === "string" ? k : k?.name).join(" ") : "";
  return normalize([item?.title, item?.name, item?.overview, item?.tagline, raw?.overview, raw?.tagline, genres, keywords].filter(Boolean).join(" "));
}
function phraseCoverage(phrase, text) {
  const terms = tokens(phrase);
  if (!terms.length) return 0;
  const matched = terms.filter(term => text.split(" ").includes(term)).length;
  return matched / terms.length;
}
export function scoreRecallEvidence(query, candidate, structured = null) {
  const extracted = structured || extractStructuredRecallClues(query);
  const text = candidateText(candidate);
  if (!text) return { score: 0, evidence: [], coverage: 0 };
  const evidence = [];
  let score = 0;
  let possible = 0;
  for (const clue of extracted.clues) {
    const coverage = phraseCoverage(clue.phrase, text);
    possible += clue.weight;
    if (coverage >= (tokens(clue.phrase).length > 1 ? 0.66 : 1)) {
      score += clue.weight * (0.7 + coverage * 0.5);
      evidence.push(clue.label + ": " + clue.phrase);
    }
  }
  const queryTokens = unique(tokens(query));
  const distinctive = queryTokens.filter(term => term.length >= 5 && !STOP.has(term));
  const matched = distinctive.filter(term => text.split(" ").includes(term));
  const coverage = distinctive.length ? matched.length / distinctive.length : 0;
  score += coverage * 3.5;
  if (candidate?.title || candidate?.name) {
    const title = normalize(candidate.title || candidate.name);
    if (title && normalize(query).includes(title) && title.length > 3) score += 4;
  }
  return { score: Number(score.toFixed(3)), evidence: evidence.slice(0, 4), coverage: Number(coverage.toFixed(3)) };
}
export function rankRecallCandidates(query, candidates = [], clues = [], limit = 40) {
  const structured = extractStructuredRecallClues([query, ...clues].filter(Boolean).join(" "));
  const input = Array.isArray(candidates) ? candidates : [];
  const scored = input.map(item => {
    const evidence = scoreRecallEvidence(query, item, structured);
    const base = Math.max(0, Number(item.plotScore) || 0);
    const score = Number((base + evidence.score).toFixed(3));
    const genres = Array.isArray(item.genre_ids) ? item.genre_ids : Array.isArray(item.raw?.genre_ids) ? item.raw.genre_ids : [];
    return { ...item, plotScore: score, recallEvidence: evidence.evidence, recallEvidenceCoverage: evidence.coverage, recallEvidenceScore: evidence.score, _recallGenres: genres };
  });
  const selected = [];
  const remaining = scored.slice();
  const genreCounts = new Map();
  const identities = new Set();
  while (remaining.length && selected.length < Math.max(1, Math.min(40, Number(limit) || 40))) {
    let bestIndex = 0, bestAdjusted = -Infinity;
    remaining.forEach((item, index) => {
      const identity = (item.media_type || "movie") + ":" + item.id;
      if (identities.has(identity)) return;
      const genrePenalty = item._recallGenres.reduce((sum, genre) => sum + (genreCounts.get(String(genre)) || 0), 0) * 0.55;
      const duplicateTitle = selected.some(previous => {
        const a = new Set(tokens(previous.title || previous.name));
        const b = tokens(item.title || item.name);
        return b.length > 1 && b.filter(token => a.has(token)).length / b.length > 0.8;
      });
      const adjusted = item.plotScore - genrePenalty - (duplicateTitle ? 2.5 : 0);
      if (adjusted > bestAdjusted) { bestAdjusted = adjusted; bestIndex = index; }
    });
    const [item] = remaining.splice(bestIndex, 1);
    const identity = (item.media_type || "movie") + ":" + item.id;
    if (identities.has(identity)) continue;
    identities.add(identity);
    item._recallGenres.forEach(genre => genreCounts.set(String(genre), (genreCounts.get(String(genre)) || 0) + 1));
    const { _recallGenres, ...clean } = item;
    clean.recallBaseScore = Number(item.plotScore) || 0;
    clean.recallDiversityScore = Number(bestAdjusted.toFixed(3));
    clean.plotScore = clean.recallDiversityScore;
    selected.push(clean);
  }
  return selected;
}

const MOODS = [
  { key: "feel-good", aliases: ["feel good", "feel-good", "uplifting", "cheer me up", "happy", "positive"], genres: [35, 10751, 12], words: ["uplifting", "heartwarming", "joy", "friendship", "hope", "comedy"] },
  { key: "mind-bending", aliases: ["mind bending", "mind-bending", "mind blowing", "mind-blowing", "thought provoking", "twisty"], genres: [878, 9648, 53], words: ["mystery", "reality", "conspiracy", "twist", "psychological", "parallel"] },
  { key: "dark", aliases: ["dark", "gritty", "bleak", "disturbing"], genres: [80, 27, 53], words: ["dark", "crime", "murder", "revenge", "psychological", "violent"] },
  { key: "romantic", aliases: ["romantic", "romance", "love story", "love stories"], genres: [10749, 18, 35], words: ["love", "romance", "relationship", "couple", "wedding"] },
  { key: "scary", aliases: ["scary", "horror", "terrifying", "frightening", "creepy"], genres: [27, 53], words: ["horror", "haunted", "ghost", "fear", "terror", "supernatural"] },
  { key: "funny", aliases: ["funny", "hilarious", "comedy", "make me laugh"], genres: [35], words: ["comedy", "funny", "humor", "hilarious"] },
  { key: "adventurous", aliases: ["adventure", "adventurous", "epic journey", "exploration"], genres: [12, 28, 14], words: ["adventure", "journey", "quest", "exploration", "survival"] },
  { key: "emotional", aliases: ["emotional", "moving", "make me cry", "tearjerker"], genres: [18, 10749], words: ["emotional", "family", "loss", "grief", "love", "inspiring"] },
  { key: "cozy", aliases: ["cozy", "comfort watch", "comforting", "wholesome", "relaxing"], genres: [10751, 35, 10749], words: ["heartwarming", "family", "friendship", "gentle", "comfort"] }
];
export function extractMoodSignals(query = "") {
  const text = normalize(query);
  return MOODS.filter(mood => mood.aliases.some(alias => {
    const phrase = normalize(alias);
    return phrase && (" " + text + " ").includes(" " + phrase + " ");
  })).map(mood => ({ key: mood.key, genres: mood.genres, words: mood.words }));
}
export function scoreMoodFit(query, candidate) {
  const moods = extractMoodSignals(query);
  if (!moods.length) return { score: 0, mood: null };
  const raw = candidate?.raw || candidate || {};
  const genres = (candidate?.genre_ids || raw.genre_ids || []).map(Number);
  const text = candidateText(candidate);
  let best = { score: 0, mood: null };
  for (const mood of moods) {
    const genreHits = mood.genres.filter(id => genres.includes(id)).length;
    const wordHits = mood.words.filter(word => text.split(" ").includes(word)).length;
    const score = genreHits * 1.35 + Math.min(2, wordHits * 0.45);
    if (score > best.score) best = { score: Number(score.toFixed(2)), mood: mood.key };
  }
  return best;
}
