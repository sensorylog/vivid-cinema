import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../downloads.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../scripts/downloads.js", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles/downloads.css", import.meta.url), "utf8");

test("downloads page exposes Windows downloads and a direct Android APK release link", () => {
  assert.match(html, /id="windows-installer"/);
  assert.match(html, /id="windows-portable"/);
  assert.match(html, /<a class="download-primary" id="android-apk"/);
  assert.match(html, /Download Android APK/);
  assert.match(html, /Windows 10 and Windows 11/);
});

test("downloads page resolves current assets from the latest GitHub release", () => {
  assert.match(script, /api\.github\.com\/repos/);
  assert.match(script, /Vivid-Cinema-Setup-/);
  assert.match(script, /Vivid-Cinema-Portable-/);
  assert.match(script, /browser_download_url/);
  assert.match(script, /release\.html_url \|\| RELEASE_PAGE/);
});

test("download buttons have safe latest-release fallbacks and wait for release lookup before navigating", () => {
  assert.match(script, /View the latest official Vivid Cinema Windows installer/);
  assert.match(script, /View the latest official Vivid Cinema portable build/);
  assert.match(script, /await releaseReady/);
  assert.match(script, /window\.location\.assign\(link\.href\)/);
  assert.match(script, /Using official release pages/);
});

test("downloads page has responsive and keyboard-focus styles", () => {
  assert.match(styles, /@media\(max-width:700px\)/);
  assert.match(styles, /:focus-visible/);
  assert.match(styles, /prefers-reduced-motion/);
});


test("downloads page advertises offline movie and TV downloads on Windows", () => {
  assert.match(html, /AVAILABLE NOW · WINDOWS APP/);
  assert.match(html, /Download movies &amp; TV shows\. Watch offline\./);
  assert.match(html, /download movies and TV episodes to your device, then watch them offline right inside the app/i);
  assert.match(html, /My Downloads/);
  assert.match(styles, /downloads-feature-status-available/);
});

test("Android APK is available while movie and TV downloads remain Windows-only", () => {
  assert.match(html, /Download Android APK/);
  assert.match(html, /official Android release/i);
  assert.match(html, /movie and TV downloads are available only inside the Vivid Cinema Windows app/i);
  assert.match(html, /Android app installer is available above/i);
  assert.match(html, /downloads-feature-status-pending/);
  assert.match(script, /android-v/);
  assert.match(script, /Vivid-Cinema-Android/);
  assert.match(script, /asset\.label === "Vivid-Cinema-Android\.apk"/);
});


test("download page never hardcodes an obsolete Windows installer fallback", async () => {
  assert.doesNotMatch(html, /Vivid-Cinema-(?:Setup|Portable)-1\.0\.\d+\.exe/);
  assert.doesNotMatch(script, /Vivid-Cinema-(?:Setup|Portable)-1\.0\.\d+\.exe/);
  assert.match(html, /scripts\/downloads\.js\?v=android-release-direct-v1/);
});
