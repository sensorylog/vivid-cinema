import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../for-you.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../scripts/for-you.js", import.meta.url), "utf8");
const recommendations = readFileSync(new URL("../scripts/recommendations.js", import.meta.url), "utf8");
const routes = readFileSync(new URL("../scripts/routes.js", import.meta.url), "utf8");
const config = readFileSync(new URL("../scripts/config.js", import.meta.url), "utf8");
const serviceWorker = readFileSync(new URL("../service-worker.js", import.meta.url), "utf8");
const appShell = readFileSync(new URL("../scripts/app-shell.js", import.meta.url), "utf8");

test("For You page is registered as a real, accessible destination", () => {
  assert.match(html, /data-vivid-page="for-you"/);
  assert.match(html, /href="for-you\.html" aria-current="page"/);
  assert.match(html, /aria-label="Primary"/);
  assert.match(html, /id="intent-query"/);
  assert.match(html, /id="recommendation-grid"/);
  assert.match(routes, /forYou: \{ path: VIVID_CONFIG\.routes\.forYou, page: "for-you" \}/);
  assert.match(config, /forYou: "for-you\.html"/);
  assert.match(serviceWorker, /"\.\/for-you\.html"/);
  assert.match(serviceWorker, /"\.\/scripts\/intent-parser\.js"/);
  assert.match(serviceWorker, /"\.\/scripts\/plot-search\.js"/);
  assert.doesNotMatch(serviceWorker, /gemini-plot-search/);
  assert.match(serviceWorker, /"\.\/styles\/vivid-for-you\.css"/);
  assert.match(appShell, /navLink\("for-you\.html", "bi-stars", "For You", page === "for-you"\)/);
  assert.equal(appShell.split('navLink("for-you.html"').length - 1, 2, "For You is available through the desktop sidebar and mobile More menu");
  assert.match(serviceWorker, /vivid-cinema-shell-v\d+/);
  assert.match(html, /id="recommendation-status"[^>]*role="status"/);
});

test("For You provides loading, empty, retry and secondary Memory states", () => {
  for (const id of ["recommendation-status", "recommendation-empty", "recommendation-error", "retry-recommendations", "feedback-undo", "undo-feedback", "continue-section", "because-section", "intent-summary"]) {
    assert.ok(html.includes('id="' + id + '"'), "missing UI state: " + id);
  }
});

test("For You wires deterministic intent parsing and canonical recommendation/feedback helpers", () => {
  assert.match(script, /from "\.\/intent-parser\.js"/);
  assert.match(script, /getIntentRecommendations/);
  assert.match(script, /getPersonalRecommendations/);
  assert.match(script, /getContinueWatching/);
  assert.match(script, /setFeedback/);
  assert.match(script, /data-remove-filter/);
  assert.match(script, /expectedRequestId !== requestId/);
  assert.match(script, /vivid:account-switched/);
  assert.match(script, /becauseItems = \[\]/);
  assert.match(script, /thisSecondaryRequest !== secondaryRequestId/);
  assert.match(script, /vivid:account-switched/);
  assert.match(script, /TV episodes ≤ /);
  assert.match(script, /parsed.anime && parsed.mediaType !== "movie"/);
  assert.match(script, /recordBehavior\("recommendation_clicked"/);
});

test("For You avoids undeclared intent state and consolidates account-switch recovery", () => {
  assert.doesNotMatch(script, /\bcurrentIntent\s*=/, "unused undeclared currentIntent assignment must not crash strict-mode modules");
  assert.equal((script.match(/window\.addEventListener\("vivid:account-switched"/g) || []).length, 1, "account switching must have one coordinated handler");
  assert.match(script, /requestId\+\+;\s*secondaryRequestId\+\+;/);
  assert.match(script, /showStatus\("Refreshing recommendations for this account…"\);\s*void loadRecommendations\(\);/);
  assert.match(script, /lastDismissedItem = null;/);
});

test("For You routes remembered-plot descriptions to deterministic catalogue matching", () => {
  assert.match(script, /isPlotDescriptionQuery\(intent\.query\)/);
  assert.match(script, /getPlotMatchRecommendations\(intent, 16\)/);
  assert.match(script, /Ranked by matching story clues/i);
});


test("For You records impressions only after a recommendation is actually viewable", () => {
  assert.match(script, /new IntersectionObserver\(/);
  assert.match(script, /entry\.intersectionRatio < 0\.5/);
  assert.match(script, /data-impression-index/);
  assert.match(script, /visibility: "at_least_50_percent"/);
  assert.doesNotMatch(script, /items\.slice\(0, 12\)\.forEach\(item => recordBehavior\("recommendation_impression"/);
});

test("For You is local-first and keeps authenticated Cloudflare AI as a selective Recall fallback", () => {
  assert.match(recommendations, /shouldUseAi = !options\.localOnly && localSignalStrength < 6/);
  assert.match(recommendations, /Local Vivid intelligence gets first refusal/);
  assert.match(recommendations, /localOnly:\s*!recallResult\?\.available/);
  assert.match(recommendations, /Vivid Recall is using local clue extraction and catalogue matching/);
  assert.match(recommendations, /getRecallClues/);
  assert.match(script, /VIVID RECALL · Local clue matching is active/);
  assert.match(html, /id="recall-chat-form"/);
  assert.match(html, /scripts\/vivid-recall-chat\.js/);
  assert.match(script, /getPlotMatchRecommendations/);
  assert.doesNotMatch(recommendations, /plotAiFallbackUrl|AIRFORCE|aiResult|fetch\(aiEndpoint/i);
  assert.doesNotMatch(script, /AI clue expansion|legacy Gemini interprets|Airforce/i);
  assert.match(html, /Catalogue-checked suggestions/);
});


test("Vivid Recall chat has a Cloudflare-independent local fallback for desktop WebViews", () => {
  const chat = readFileSync(new URL("../scripts/vivid-recall-chat.js", import.meta.url), "utf8");
  assert.match(chat, /getPlotMatchRecommendations\(intent, 5, \{ localOnly: true \}\)/);
  assert.match(chat, /await fallbackToLocalSearch\(version\)/);
  assert.match(chat, /Local Recall found/);
  assert.match(recommendations, /shouldUseAi = !options\.localOnly && localSignalStrength < 6/);
});


test("For You presents Recall, mood discovery, and personalised picks as separate destinations", () => {
  assert.match(html, /id="recall-section"/);
  assert.match(html, /id="explore-section"/);
  assert.match(html, /id="recommendations-section"/);
  assert.match(html, /href="#recall-section"/);
  assert.match(html, /href="#explore-section"/);
  assert.match(html, /href="#recommendations-section"/);
  assert.match(html, /YOUR WORLD OF ENTERTAINMENT/);
  assert.match(html, /START WITH A CLUE/);
  assert.match(html, /id="recall-chat-form"/);
  assert.match(html, /id="continue-section"/);
  assert.match(html, /id="because-section"/);
  assert.match(html, /href="live.html"/);
});

test("For You flagship stylesheet includes responsive, focus, and reduced-motion treatments", () => {
  const styles = readFileSync(new URL("../styles/vivid-for-you.css", import.meta.url), "utf8");
  assert.match(styles, /--fy-accent/);
  assert.match(styles, /@media \(max-width: 600px\)/);
  assert.match(styles, /:focus-visible/);
  assert.match(styles, /prefers-reduced-motion: reduce/);
  assert.match(styles, /vivid-discovery-action/);
  assert.match(styles, /recall-chat-results/);
});

test("Recall title verification supports strict canonical and alternate-title checks", () => {
  const recall = readFileSync(new URL("../scripts/vivid-recall-chat.js", import.meta.url), "utf8");
  const tmdb = readFileSync(new URL("../scripts/tmdb.js", import.meta.url), "utf8");
  const serviceWorker = readFileSync(new URL("../service-worker.js", import.meta.url), "utf8");
  assert.match(recall, /matchesRecallTitle\(title, item\)/);
  assert.match(recall, /movieAlternativeTitles/);
  assert.match(recall, /tvAlternativeTitles/);
  assert.match(recall, /CATALOGUE-CHECKED POSSIBLE MATCHES/);
  assert.match(tmdb, /movieAlternativeTitles: /);
  assert.match(tmdb, /tvAlternativeTitles: /);
  assert.match(serviceWorker, /\.\/scripts\/recall-matching\.js/);
});
