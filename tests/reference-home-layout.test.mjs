import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [home, shell, layout, behavior] = await Promise.all([
  readFile(new URL("../home.html", import.meta.url), "utf8"),
  readFile(new URL("../scripts/app-shell.js", import.meta.url), "utf8"),
  readFile(new URL("../styles/vivid-reference-layout.css", import.meta.url), "utf8"),
  readFile(new URL("../scripts/home-reference-layout.js", import.meta.url), "utf8")
]);

test("home uses the reference three-column streaming composition", () => {
  assert.match(home, /vivid-reference-layout\.css/);
  assert.match(layout, /grid-template-columns:\s*minmax\(0,\s*1fr\)\s+258px/);
  assert.match(layout, /vivid-home-context-rail/);
  assert.match(layout, /height: clamp\(250px, 34vh, 340px\)/);
  assert.match(layout, /--vivid-sidebar-width:\s*224px/);
  assert.match(layout, /vivid-nav-section-label/);
});

test("reference shell overrides the former narrow icon rail across desktop routes", () => {
  assert.match(shell, /ensureReferenceLayoutStyles\(\)/);
  assert.match(shell, /vivid-reference-layout\.css/);
  assert.match(shell, /navGroup\("Menu", explore\) \+ navGroup\("Library", library\) \+ navGroup\("General", personal\)/);
  assert.match(layout, /padding-left:\s*224px/);
  assert.match(layout, /width:\s*224px/);
  assert.match(layout, /@media \(max-width: 640px\)/);
});

test("popular movie and TV shelves lead the central catalogue without replacing live data", () => {
  assert.match(behavior, /\.vivid-section-wrap/);
  assert.match(behavior, /shelves\.insertBefore\(movies, first\)/);
  assert.match(behavior, /shelves\.insertBefore\(tv, afterMovies\)/);
  assert.match(home, /id="trending-rail"/);
  assert.match(home, /id="movies-rail"/);
  assert.match(home, /id="tv-rail"/);
  assert.match(home, /id="continue-rail"/);
});

test("home follows the reference composition and removes irrelevant home-only blocks", () => {
  assert.match(behavior, /continue-section/);
  assert.match(behavior, /top-rated/);
  assert.match(behavior, /vivid-catalogue-chips/);
  assert.match(behavior, /vivid-download-promo/);
  assert.match(behavior, /data-app-download-link/);
  assert.match(layout, /aspect-ratio:2\.15\/1/);
  assert.match(layout, /vivid-reference-side-catalogue/);
});

test("website home has no app download CTA, back button or offline media controls", () => {
  assert.doesNotMatch(behavior, /offline player|media download/i);
  assert.match(behavior, /data-app-download-link/);
  assert.match(behavior, /\.vivid-back-button/);
  assert.match(home, /vivid-mobile-nav/);
  assert.doesNotMatch(home, /href="downloads\.html"/);
  assert.doesNotMatch(home, /vivid-download-promo/);
});
