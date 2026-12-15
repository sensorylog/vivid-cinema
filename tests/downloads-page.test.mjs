import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../downloads.html", import.meta.url), "utf8");
const script = readFileSync(new URL("../scripts/downloads.js", import.meta.url), "utf8");
const styles = readFileSync(new URL("../styles/downloads.css", import.meta.url), "utf8");

test("downloads page exposes direct Windows and Android app downloads", () => {
  assert.match(html, /id="windows-installer"/);
  assert.match(html, /id="windows-portable"/);
  assert.match(html, /id="android-apk"/);
  assert.match(html, /Download Android APK/);
  assert.match(html, /Windows and Android apps/);
  assert.match(html, /Windows 10 and Windows 11/);
  assert.doesNotMatch(html, /id="android-app-listing"/);
  assert.doesNotMatch(html, /Android APK downloads are currently unavailable/);
});

