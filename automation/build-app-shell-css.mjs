import { readFile, writeFile } from "node:fs/promises";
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

const normalizeNewlines = value => value.replace(/\\r\\n?/g, "\\n");
const sections = await Promise.all(sources.map(async relativePath => {
  const content = normalizeNewlines(await readFile(path.join(root, relativePath), "utf8"));
  return `/* ===== ${relativePath} ===== */\n${content}`;
}));
const sidebarLayout = normalizeNewlines(await readFile(path.join(root, "styles/vivid-sidebar-layout.css"), "utf8"));
const expected = [...sections, sidebarLayout].join("\n");
const outputPath = path.join(root, "styles/vivid-app-shell.css");
const checkOnly = process.argv.includes("--check");

if (checkOnly) {
  const current = normalizeNewlines(await readFile(outputPath, "utf8"));
  if (current !== expected) {
    process.stderr.write("styles/vivid-app-shell.css is out of sync. Run npm run build:app-shell-css.\n");
    process.exitCode = 1;
  } else {
    process.stdout.write("App-shell CSS bundle is up to date.\n");
  }
} else {
  await writeFile(outputPath, expected, "utf8");
  process.stdout.write("Built styles/vivid-app-shell.css from its nine source stylesheets.\n");
}
