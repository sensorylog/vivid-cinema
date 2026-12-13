import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../downloads.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../scripts/downloads.js", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles/downloads.css", import.meta.url), "utf8");

test("downloads page offers Windows installers and a direct Android APK link", () => {
  assert.match(html, /id="windows-installer"/);
  assert.match(html, /id="windows-portable"/);
  assert.match(html, /id="android-apk"/);
  assert.doesNotMatch(html, /id="android-apk"[^>]*disabled/);
  assert.match(html, /Download Android APK/);
  assert.match(html, /Windows 10 and Windows 11/);
});

test("downloads page resolves Windows and Android assets from their independent release channels", () => {
  assert.match(script, /RELEASE_API/);
  assert.match(script, /ANDROID_RELEASES_API/);
  assert.match(script, /Vivid-Cinema-Setup-/);
  assert.match(script, /Vivid-Cinema-Portable-/);
  assert.match(script, /Vivid-Cinema-Android\.apk/);
  assert.match(script, /browser_download_url/);
  assert.match(script, /selectLatestAndroidRelease/);
});

test("download buttons have safe latest-release fallbacks and wait for release lookup before navigating", () => {
  assert.match(script, /View the latest official Vivid Cinema Windows installer/);
  assert.match(script, /View the latest official Vivid Cinema portable build/);
  assert.match(script, /View official Vivid Cinema Android releases/);
  assert.match(script, /await releaseReady/);
  assert.match(script, /window\.location\.assign\(link\.href\)/);
  assert.match(script, /Using official release pages/);
});

test("downloads page has responsive and keyboard-focus styles", () => {
  assert.match(styles, /@media\(max-width:700px\)/);
  assert.match(styles, /:focus-visible/);
  assert.match(styles, /prefers-reduced-motion/);
});


test("downloads page advertises offline downloads on Windows and Android", () => {
  assert.match(html, /AVAILABLE NOW · WINDOWS \+ ANDROID APPS/);
  assert.match(html, /Download movies &amp; TV shows\. Watch offline\./);
  assert.match(html, /download movies and TV episodes to your device, then watch them offline right inside the app/i);
  assert.match(html, /My Downloads/);
  assert.match(styles, /downloads-feature-status-available/);
});

test("website downloads remain under development while app downloads are available", () => {
  assert.match(html, /WEBSITE DOWNLOADS IN DEVELOPMENT/);
  assert.match(html, /Movie and TV downloads are available inside the Vivid Cinema Windows and Android apps/i);
  assert.match(html, /Direct downloads from the website are still in development/i);
  assert.match(html, /downloads-feature-status-pending/);
});


test("download page never hardcodes an obsolete Windows installer fallback", async () => {
  assert.doesNotMatch(html, /Vivid-Cinema-(?:Setup|Portable)-1\.0\.\d+\.exe/);
  assert.doesNotMatch(script, /Vivid-Cinema-(?:Setup|Portable)-1\.0\.\d+\.exe/);
  assert.match(html, /scripts\/downloads\.js\?v=android-channel-v1/);
});
