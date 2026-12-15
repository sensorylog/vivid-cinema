import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../downloads.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../scripts/downloads.js", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles/downloads.css", import.meta.url), "utf8");

test("downloads page exposes Windows downloads and an Android listing without a website APK action", () => {
  assert.match(html, /id="windows-installer"/);
  assert.match(html, /id="windows-portable"/);
  assert.match(html, /id="android-app-listing"/);
  assert.match(html, /Android APK downloads are currently unavailable from this website/);
  assert.doesNotMatch(html, /id="android-apk"/);
  assert.doesNotMatch(html, /Download Android APK/);
  assert.match(html, /id="android-release-version"/);
  assert.match(html, /Windows 10 and Windows 11/);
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
  assert.match(html, /Downloads directly from the website are not available yet/);
  assert.match(styles, /downloads-offline-grid/);
});

test("Android remains listed but cannot be downloaded from the website", () => {
  assert.match(html, /Vivid for Android/);
  assert.match(html, /id="android-app-listing"/);
  assert.match(html, /aria-disabled="true"/);
  assert.doesNotMatch(html, /releases\/download\/android-v/);
  assert.doesNotMatch(html, /Download Android APK/);
  assert.match(html, /Download on Android/);
  assert.match(html, /Download on Windows/);
  assert.match(script, /android-v/);
  assert.match(script, /vivid-cinema\.apk/);
  assert.match(script, /asset\.name === "vivid-cinema\.apk"/);
  assert.match(script, /compareWindowsTags/);
  assert.match(script, /compareAndroidTags/);
  assert.match(script, /ANDROID_STABLE_TAG = "android-v3\\.0\\.4"/);
  assert.match(script, /item\\.tag_name === ANDROID_STABLE_TAG/);
  assert.doesNotMatch(script, /android-v3\\.0\\.5/);
});


test("download page never hardcodes an obsolete Windows installer fallback", async () => {
  assert.doesNotMatch(html, /Vivid-Cinema-(?:Setup|Portable)-1\.0\.\d+\.exe/);
  assert.doesNotMatch(script, /Vivid-Cinema-(?:Setup|Portable)-1\.0\.\d+\.exe/);
  assert.match(html, /scripts\/downloads\.js\?v=separate-platform-versions-v8/);
});
