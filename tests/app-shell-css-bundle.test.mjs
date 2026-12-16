import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const normalizeNewlines = value => value.replace(/\r\n?/g, "\n");
const sources = [
  "styles/tokens.css",
  "styles/typography.css",
  "styles/spacing.css",
  "styles/motion.css",
  "styles/theme.css",
  "styles/vivid-media-layout.css",
  "styles/vivid-premium-experience.css",
  "styles/vivid-unified-experience.css"
];

test("app-shell CSS bundle exactly matches its maintained source stylesheets", async () => {
  const sections = await Promise.all(sources.map(async relativePath => {
    const content = normalizeNewlines(await readFile(path.join(root, relativePath), "utf8"));
    return `/* ===== ${relativePath} ===== */\n${content}`;
  }));
  const sidebarLayout = normalizeNewlines(await readFile(path.join(root, "styles/vivid-sidebar-layout.css"), "utf8"));
  const expected = [...sections, sidebarLayout].join("\n");
  const actual = normalizeNewlines(await readFile(path.join(root, "styles/vivid-app-shell.css"), "utf8"));
  assert.equal(actual, expected, "run npm run build:app-shell-css after changing an app-shell source stylesheet");
});

test("global quality standard ships through the app shell and every standalone route", async () => {
  const unified = await readFile(path.join(root, "styles/vivid-unified-experience.css"), "utf8");
  const bundled = await readFile(path.join(root, "styles/vivid-app-shell.css"), "utf8");
  const appShell = await readFile(path.join(root, "scripts/app-shell.js"), "utf8");
  const staticBuild = await readFile(path.join(root, "automation/build-static-dist.mjs"), "utf8");

  assert.match(unified, /VIVID GLOBAL QUALITY STANDARD/);
  assert.match(unified, /text-transform:none/);
  assert.match(unified, /prefers-reduced-motion:reduce/);
  assert.match(unified, /forced-colors:active/);
  assert.ok(bundled.includes("VIVID GLOBAL QUALITY STANDARD"), "the generated Windows, Android and web app-shell bundle must contain the shared standard");
  assert.match(appShell, /vivid-app-shell\.css\?v=23/);
  assert.match(staticBuild, /vivid-unified-experience\.css\?v=7/);
  assert.match(staticBuild, /sharedLayerLink/, "existing standalone stylesheet links must be refreshed in place instead of duplicated");
});
