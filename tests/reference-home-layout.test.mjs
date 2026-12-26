import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const home = readFileSync(new URL("../home.html", import.meta.url), "utf8");
const shell = readFileSync(new URL("../scripts/app-shell.js", import.meta.url), "utf8");
const layout = readFileSync(new URL("../styles/vivid-reference-home.css", import.meta.url), "utf8");
const sidebar = readFileSync(new URL("../styles/vivid-reference-sidebar.css", import.meta.url), "utf8");
const awardsPage = readFileSync(new URL("../awards.html", import.meta.url), "utf8");
const celebritiesPage = readFileSync(new URL("../celebrities.html", import.meta.url), "utf8");
const awardsScript = readFileSync(new URL("../scripts/awards-page.js", import.meta.url), "utf8");
const celebritiesScript = readFileSync(new URL("../scripts/celebrities-page.js", import.meta.url), "utf8");
const discoverPage = readFileSync(new URL("../discover.html", import.meta.url), "utf8");
const libraryPage = readFileSync(new URL("../library.html", import.meta.url), "utf8");
const libraryScript = readFileSync(new URL("../scripts/library-page.js", import.meta.url), "utf8");

test("home keeps The Vivid Edit as the focal point and Continue Watching as its only companion", () => {
  const rail = home.slice(home.indexOf('class="vivid-home-context-rail"'));
  assert.match(rail, /id="vivid-edit-section"/);
  assert.match(rail, /id="vivid-edit-card"/);
  assert.match(rail, /id="vivid-edit-image"/);
  assert.match(rail, /id="continue-section"/);
  assert.match(rail, /id="continue-rail"/);
  assert.doesNotMatch(rail, /id="top-rated"|vivid-context-genre-grid/);
});

test("The Vivid Edit reuses personalized discovery, excludes existing homepage titles, and requires quality metadata", () => {
  assert.match(readFileSync(new URL("../script.js", import.meta.url), "utf8"), /getPersonalRecommendations\(40\)/);
  const homeScript = readFileSync(new URL("../script.js", import.meta.url), "utf8");
  assert.match(homeScript, /forYouItems\.length>=12/);
  assert.match(homeScript, /forYouTypeCounts\[type\]>=9/);
  assert.match(homeScript, /querySelectorAll\("\.vivid-card\[data-id\]\[data-type\]"\)/);
  assert.match(homeScript, /excludedTitles\.has\(normalizedTitle\)/);
  assert.match(homeScript, /renderVividEdit\(vividEditCandidates,vividEditForYou\)/);
  assert.match(homeScript, /getContinueWatching\(3\)/);
  assert.match(homeScript, /votes>=80&&rating>=6\.2/);
  assert.match(homeScript, /surface:"vivid-edit"/);
  assert.match(layout, /\.vivid-edit-card/);
});

test("desktop home places the context rail beside, not inside, the main artwork column", () => {
  const mainOpen = home.indexOf('<main id="home">');
  const mainClose = home.indexOf("</main>", mainOpen);
  const rail = home.indexOf('<aside class="vivid-home-context-rail"');
  assert.ok(mainOpen >= 0 && mainClose > mainOpen && rail > mainClose,
    "the discovery rail must be a sibling after the centre main closes");
  assert.match(home.slice(mainClose, rail), /^<\/main>\s*$/);
});

test("desktop reference hero retains the large immersive feature height", () => {
  assert.match(layout, /height: clamp\(560px, calc\(100svh - 64px\), 760px\) !important/);
  assert.match(layout, /min-height: 560px !important/);
});

test("website home exposes the official downloads page through desktop, promo, and footer links", () => {
  assert.ok((home.match(/href="downloads\.html" data-app-download-link/g) || []).length >= 3);
  assert.match(home, /class="vivid-download-promo"/);
});

test("reference home layout loads after the shared shell stylesheet", () => {
  assert.match(shell, /vivid-app-shell\.css\?v=23/);
  assert.match(shell, /vivid-reference-home\.css\?v=reference-home-3/);
  assert.match(shell, /reference composition after the shared shell layer/i);
});

test("reference layout is scoped to the desktop Vivid home and preserves tablet/mobile layouts", () => {
  assert.match(layout, /body\.vivid-cinema-home\.vivid-sidebar-layout/);
  assert.match(layout, /@media \(max-width: 1119px\)/);
  assert.match(layout, /@media \(max-width: 640px\)/);
  assert.doesNotMatch(layout, /^\s*\.vivid-navlinks\s*\{/m);
  assert.match(sidebar, /@media \(min-width: 1120px\)/);
  assert.match(sidebar, /vivid-nav-section-label/);
  assert.match(sidebar, /vivid-navlinks a span/);
});

test("Awards and Celebrities are real pages connected to desktop and mobile navigation", () => {
  assert.match(shell, /awards\.html/);
  assert.match(shell, /celebrities\.html/);
  assert.match(shell, /"awards"/);
  assert.match(shell, /"celebrities"/);
  assert.match(awardsPage, /data-vivid-page="awards"/);
  assert.match(celebritiesPage, /data-vivid-page="celebrities"/);
  assert.match(awardsScript, /tmdbApi\.topRatedMovies/);
  assert.match(awardsScript, /tmdbApi\.topRatedTv/);
  assert.match(celebritiesScript, /person\/popular/);
  assert.match(celebritiesScript, /person\.html\?id=/);
});

test("existing website routes invalidate cached app-shell modules for the new sidebar", () => {
  assert.match(home, /scripts\/app-shell\.js\?v=nav-fix-1/);
  assert.match(discoverPage, /scripts\/app-shell\.js\?v=nav-fix-1/);
  assert.match(libraryPage, /scripts\/app-shell\.js\?v=nav-fix-1/);
});

test("Library navigation destinations open the matching saved-title lists", () => {
  assert.match(shell, /library\.html\?tab=history/);
  assert.match(shell, /library\.html\?tab=watchLater/);
  assert.match(shell, /library\.html\?tab=completed/);
  assert.match(libraryPage, /data-library-tab="completed"/);
  assert.match(libraryScript, /source\.completed/);
  assert.match(libraryScript, /activeCollection === "completed"/);
  assert.match(libraryScript, /requestedTab/);
});


test("home catalogue tabs contain only Movies, TV Shows and Anime", () => {
  const start = home.indexOf('class="vivid-home-quick-tabs"');
  const tabs = home.slice(start, home.indexOf("</nav>", start));
  assert.match(tabs, /Movies/);
  assert.match(tabs, /TV Shows/);
  assert.match(tabs, /Anime/);
  assert.doesNotMatch(tabs, /Search|vivid-home-quick-search/);
});

test("shared sidebar omits duplicate global Search and notification controls on every page", () => {
  const start = shell.indexOf("function syncDesktopNavigation() {");
  const end = shell.indexOf("\nfunction syncMoreNavigation", start);
  const desktop = shell.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.doesNotMatch(desktop, /className = "vivid-nav-tools"|className = "vivid-search-trigger|className = "vivid-notification-button|release-alert-button/);
});

test("home never receives the generic page Back control", () => {
  assert.match(shell, /page === "home" \|\| page === "profiles"/);
  assert.match(shell, /Never inject a page-level Back control on Home/);
});

test("desktop centre column and hero expand fully up to the right rail", () => {
  assert.match(layout, /\.vivid-home \{[\s\S]*?max-width: none !important/);
  assert.match(layout, /#home \{[\s\S]*?max-width: none !important/);
  assert.match(layout, /#hero \{[\s\S]*?width: 100% !important;[\s\S]*?max-width: none !important/);
  assert.match(layout, /column-gap: 18px !important/);
});


test("home header does not render legacy search or notification controls", () => {
  assert.doesNotMatch(home, /class="vivid-search-trigger"/);
  assert.doesNotMatch(home, /id="release-alert-button"/);
});
