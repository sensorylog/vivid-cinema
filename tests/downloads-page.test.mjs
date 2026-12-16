import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../downloads.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../scripts/downloads.js", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles/downloads.css", import.meta.url), "utf8");

test("downloads page exposes Windows downloads and keeps Android APK unavailable", () => {
  assert.match(html, /id="windows-installer"/);
  assert.match(html, /id="windows-portable"/);
  assert.match(html, /id="android-apk"/);
  assert.match(html, /APK download unavailable/);
  assert.match(html, /Vivid for Android/);
  assert.match(html, /Android APK and website downloads are temporarily unavailable/);
  assert.match(html, /Windows 10 and Windows 11/);
  assert.doesNotMatch(html, /id="android-app-listing"/);
  assert.doesNotMatch(html, /Android APK downloads are currently unavailable/);
});

test("downloads page resolves current assets from the latest GitHub release", () => {
  assert.match(script, /api\.github\.com\/repos/);
  assert.match(script, /Vivid-Cinema-Setup-/);
  assert.match(script, /Vivid-Cinema-Portable-/);
  assert.match(script, /browser_download_url/);
  assert.match(script, /setReleaseFallback\(\)/);
  assert.match(script, /RELEASE_PAGE/);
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


test("downloads page advertises offline movie and TV downloads on Windows and Android", () => {
  assert.match(html, /OFFLINE VIEWING/);
  assert.match(html, /Take your downloads with you\./);
  assert.match(html, /Download on Windows/);
  assert.match(html, /Download on Android/);
  assert.match(html, /Android APK and website downloads are temporarily unavailable/);
  assert.match(styles, /downloads-offline-grid/);
});

test("Android listing remains visible while its website APK action is disabled", () => {
  assert.match(html, /Vivid for Android/);
  assert.match(html, /id="android-apk"[^>]*aria-disabled="true"/);
  assert.match(html, /APK download unavailable/);
  assert.match(script, /androidLink\?\.removeAttribute\("href"\)/);
  assert.doesNotMatch(script, /setDownload\("android-apk"/);
  assert.match(html, /Download on Android/);
  assert.match(html, /Download on Windows/);
});


test("download page never hardcodes an obsolete Windows installer fallback", async () => {
  assert.doesNotMatch(html, /Vivid-Cinema-(?:Setup|Portable)-1\.0\.\d+\.exe/);
  assert.doesNotMatch(script, /Vivid-Cinema-(?:Setup|Portable)-1\.0\.\d+\.exe/);
  assert.match(html, /scripts\/downloads\.js\?v=windows-android-app-downloads-v2/);
});
