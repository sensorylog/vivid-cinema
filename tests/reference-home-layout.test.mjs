import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const home = readFileSync(new URL("../home.html", import.meta.url), "utf8");
const shell = readFileSync(new URL("../scripts/app-shell.js", import.meta.url), "utf8");
const layout = readFileSync(new URL("../styles/vivid-reference-home.css", import.meta.url), "utf8");
const sidebar = readFileSync(new URL("../styles/vivid-reference-sidebar.css", import.meta.url), "utf8");

test("home keeps the live catalogue sections in the discovery companion rail", () => {
  const rail = home.slice(home.indexOf('class="vivid-home-context-rail"'));
  assert.match(rail, /id="continue-section"/);
  assert.match(rail, /id="continue-rail"/);
  assert.match(rail, /id="top-rated"/);
  assert.match(rail, /id="top-rated-rail"/);
  assert.match(rail, /vivid-context-genre-grid/);
});

test("website home does not expose Windows or Android download actions", () => {
  assert.doesNotMatch(home, /downloads\.html|data-app-download-link/);
});

test("reference home layout loads after the shared shell stylesheet", () => {
  assert.match(shell, /vivid-app-shell\.css\?v=22/);
  assert.match(shell, /vivid-reference-home\.css\?v=reference-home-2/);
  assert.match(shell, /reference composition after the shared shell layer/i);
});

test("reference layout is scoped to the desktop Vivid home and preserves tablet/mobile layouts", () => {
  assert.match(layout, /body\.vivid-cinema-home\.vivid-sidebar-layout/);
  assert.match(layout, /@media \(max-width: 1119px\)/);
  assert.match(layout, /@media \(max-width: 640px\)/);
  assert.doesNotMatch(layout, /^\s*\.vivid-navlinks\s*\{/m);
});
