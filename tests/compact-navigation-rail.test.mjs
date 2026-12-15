import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [shell, styles, bundle] = await Promise.all([
  readFile(new URL("../scripts/app-shell.js", import.meta.url), "utf8"),
  readFile(new URL("../styles/vivid-sidebar-layout.css", import.meta.url), "utf8"),
  readFile(new URL("../styles/vivid-app-shell.css", import.meta.url), "utf8")
]);

test("desktop navigation is a permanent slim icon rail with hover and focus labels", () => {
  const start = shell.indexOf("function syncDesktopNavigation() {");
  const end = shell.indexOf("\nfunction syncMoreNavigation", start);
  const implementation = shell.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(implementation, /vivid-sidebar-layout/);
  assert.match(implementation, /vivid-navlinks/);
  assert.doesNotMatch(implementation, /vivid-sidebar-expanded|data-vivid-sidebar-toggle|vivid-navigation-backdrop|vivid-navigation-trigger|scrollTo\(|pageScrollLock|lockPageScroll|unlockPageScroll/);
  assert.match(styles, /--vivid-sidebar-width:76px/);
  assert.match(styles, /padding-left:var\(--vivid-sidebar-width\)!important/);
  assert.match(styles, /overflow-y:auto!important/);
  assert.match(styles, /vivid-navlinks a span/);
  assert.match(styles, /a:hover span/);
  assert.match(styles, /a:focus-visible span/);
  assert.match(styles, /@media\(max-width:640px\)/);
  assert.match(styles, /padding-left:0!important/);
});

test("generated app-shell CSS contains the permanent rail source", () => {
  assert.ok(bundle.endsWith(styles));
});

test("sidebar active states cover real Vivid route families", () => {
  const start = shell.indexOf("function buildPrimaryLinks(page) {");
  const end = shell.indexOf("\nfunction ensureSidebarNavigation()", start);
  const implementation = shell.slice(start, end);
  assert.match(implementation, /page === "news-story"/);
  assert.match(implementation, /page === "african-stories-watch"/);
  assert.match(implementation, /page === "african-stories-submit"/);
  assert.match(implementation, /page === "anime-streaming"/);
  assert.match(implementation, /page === "parent-controls"/);
  assert.match(implementation, /page === "achievements"/);
  assert.match(implementation, /page === "downloads-library" \|\| page === "my-downloads"/);
  assert.match(implementation, /collection\.html\?collection=movies/);
  assert.match(implementation, /collection\.html\?collection=tv/);
});


test("shared desktop navigation never injects duplicate Search or Notifications controls", () => {
  const start = shell.indexOf("function syncDesktopNavigation() {");
  const end = shell.indexOf("\\nfunction syncMoreNavigation", start);
  const desktop = shell.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.doesNotMatch(desktop, /vivid-search-trigger|vivid-nav-search|release-alert-button|vivid-notification-button|vivid-shell-notification-link/);
  assert.match(desktop, /Global Search and Notifications were duplicated/);
  assert.match(shell, /navLink\\("search.html", "bi-search", "Search"/);
  assert.equal(desktop.includes("<\\\\/i>"), false);
});
