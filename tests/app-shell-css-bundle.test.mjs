import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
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
    const content = await readFile(path.join(root, relativePath), "utf8");
    return `/* ===== ${relativePath} ===== */\n${content}`;
  }));
  const sidebarLayout = await readFile(path.join(root, "styles/vivid-sidebar-layout.css"), "utf8");
  const expected = [...sections, sidebarLayout].join("\n");
  const actual = await readFile(path.join(root, "styles/vivid-app-shell.css"), "utf8");
  assert.equal(actual, expected, "run npm run build:app-shell-css after changing an app-shell source stylesheet");
});
