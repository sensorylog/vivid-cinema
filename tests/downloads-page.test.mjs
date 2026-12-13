import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../downloads.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../scripts/downloads.js", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles/downloads.css", import.meta.url), "utf8");

test("downloads page offers Windows installers and keeps Android APK unavailable during final validation", () => {
  assert.match(html, /id="windows-installer"/);
  assert.match(html, /id="windows-portable"/);
  assert.match(html, /id="android-apk"/);
  assert.match(html, /class="download-primary download-unavailable" id="android-apk" aria-disabled="true"/);
  assert.match(html, /Android APK temporarily unavailable/);
  assert.match(html, /Public download returns after device validation/);
  assert.match(html, /Windows 10 and Windows 11/);
});

test("downloads page resolves only the official Windows release assets", () => {
  assert.match(script, /RELEASE_API/);
  assert.doesNotMatch(script, /ANDROID_RELEASES_API/);
  assert.match(script, /Vivid-Cinema-Setup-/);
  assert.match(script, /Vivid-Cinema-Portable-/);
  assert.doesNotMatch(script, /Vivid-Cinema-Android\.apk/);
  assert.match(script, /browser_download_url/);
  assert.doesNotMatch(script, /selectLatestAndroidRelease/);
});

test("download buttons have safe latest-release fallbacks and wait for release lookup before navigating", () => {
  assert.match(script, /View the latest official Vivid Cinema Windows installer/);
  assert.match(script, /View the latest official Vivid Cinema portable build/);
  assert.doesNotMatch(script, /View official Vivid Cinema Android releases/);
  assert.match(script, /await releaseReady/);
  assert.match(script, /window\.location\.assign\(link\.href\)/);
  assert.match(script, /Windows release details are temporarily unavailable/);
});

test("downloads page has responsive and keyboard-focus styles", () => {
  assert.match(styles, /@media\(max-width:700px\)/);
  assert.match(styles, /:focus-visible/);
  assert.match(styles, /prefers-reduced-motion/);
});


test("downloads page clearly states Windows availability and Android final-validation status", () => {
  assert.match(html, /WINDOWS AVAILABLE · ANDROID IN FINAL VALIDATION/);
  assert.match(html, /Download movies &amp; TV shows\. Watch offline\./);
  assert.match(html, /Windows app downloads are available now/i);
  assert.match(html, /Android's redesigned movie and series download library and offline player are in final validation/i);
  assert.match(html, /My Downloads/);
  assert.match(styles, /downloads-feature-status-available/);
});

test("website media downloads remain unavailable while app downloads stay app-only", () => {
  assert.match(html, /WEBSITE DOWNLOADS IN DEVELOPMENT/);
  assert.match(html, /Direct media downloads from the website are unavailable/i);
  assert.match(html, /Movie and TV downloads are handled inside the official apps only/i);
  assert.match(html, /downloads-feature-status-pending/);
});


test("download page never hardcodes an obsolete Windows installer fallback", async () => {
  assert.doesNotMatch(html, /Vivid-Cinema-(?:Setup|Portable)-1\.0\.\d+\.exe/);
  assert.doesNotMatch(script, /Vivid-Cinema-(?:Setup|Portable)-1\.0\.\d+\.exe/);
  assert.match(html, /scripts\/downloads\.js\?v=android-channel-v1/);
});
