import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../desktop/main.cjs", import.meta.url), "utf8");

test("Windows startup process metrics remain opt-in", () => {
  assert.match(source, /const startupDiagnosticsEnabled = process\.env\.VIVID_PERF_DIAGNOSTICS === "1"\s*\|\|\s*app\.commandLine\.hasSwitch\("vivid-perf"\)/);
  assert.match(source, /function markStartup\(stage\)\s*\{\s*if \(!startupDiagnosticsEnabled\) return;/);
});

test("opt-in startup diagnostics include Electron process-tree CPU and memory snapshots", () => {
  assert.match(source, /app\.getAppMetrics\(\)\.map\(metric =>/);
  assert.match(source, /cpuPercent:/);
  assert.match(source, /workingSetMiB:/);
  assert.match(source, /privateMiB:/);
  assert.match(source, /\[Vivid startup metrics\]/);
});

test("startup diagnostics do not serialize page URLs or user content", () => {
  const marker = source.slice(source.indexOf("function markStartup(stage)"), source.indexOf("function normalizeDownloadOwner"));
  assert.doesNotMatch(marker, /getURL\(|location\.|document\.|account|profileName|titleText/);
});
