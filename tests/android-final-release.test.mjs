import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Android keeps approved in-app ads but disables click-triggered popunders", async () => {
  const advertising = await readFile(new URL("../scripts/advertising.js", import.meta.url), "utf8");
  const main = await readFile(new URL("../android-native/app/src/main/java/com/vividcinema/app/MainActivity.kt", import.meta.url), "utf8");
  assert.match(advertising, /createNativePlacements\(\)/);
  assert.match(advertising, /loadSocialBar\(\)/);
  assert.match(advertising, /VividCinemaAndroid\/i\.test\(navigator\.userAgent\)\) return/);
  assert.doesNotMatch(advertising, /native Android app is ad-free/);
  assert.doesNotMatch(main, /ADVERTISING_MODULES/);
  assert.doesNotMatch(main, /return emptyResponse\("text\/javascript"\)/);
  assert.match(main, /if \(!request\.hasGesture\(\)\) return true/);
  assert.match(main, /if \(uri\.isAdvertisingHost\(\)\) return true/);
});

test("native Downloads exposes search, filters, sorting, selection and batch cleanup", async () => {
  const native = await readFile(new URL("../scripts/downloads/native-android.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../styles/native-downloads.css", import.meta.url), "utf8");
  for (const token of ["data-search","data-filter","data-sort","data-select-all","data-delete-selected","data-delete-completed","Watch offline","Retry download"]) {
    assert.ok(native.includes(token), "missing native downloads feature: " + token);
  }
  assert.match(native, /setInterval\(\(\) => void refresh\(\), 2500\)/);
  assert.match(css, /\.vivid-native-downloads-stats/);
  assert.match(css, /\.vivid-native-download-card/);
  assert.match(css, /prefers-reduced-motion/);
});

test("offline player uses a custom cinematic controller and persists resume position", async () => {
  const player = await readFile(new URL("../android-native/app/src/main/java/com/vividcinema/app/download/VividOfflinePlayerActivity.kt", import.meta.url), "utf8");
  assert.match(player, /useController = false/);
  assert.match(player, /private fun buildToolsBar\(\): FrameLayout/);
  assert.match(player, /private fun updateProgress\(\)/);
  assert.match(player, /private fun persistPosition\(force: Boolean\)/);
  assert.match(player, /resumePreferences\.edit\(\)\.putLong/);
  assert.match(player, /showTrackDialog\(C\.TRACK_TYPE_AUDIO/);
  assert.match(player, /showTrackDialog\(C\.TRACK_TYPE_TEXT/);
  assert.match(player, /scheduleHideControls\(\)/);
  assert.match(player, /DecoderMode\.FFMPEG/);
});

test("final Android release version and public workflow agree", async () => {
  const gradle = await readFile(new URL("../android-native/app/build.gradle.kts", import.meta.url), "utf8");
  const workflow = await readFile(new URL("../.github/workflows/android-debug-apk.yml", import.meta.url), "utf8");
  assert.match(gradle, /versionCode = 3000000/);
  assert.match(gradle, /versionName = "3\.0\.0"/);
  assert.match(workflow, /android-v3\.0\.0/);
  assert.match(workflow, /Vivid Cinema Android 3\.0\.0/);
  assert.match(workflow, /Verify update compatibility with the existing public APK/);
  assert.match(workflow, /android-v2\.0\.7/);
  assert.match(workflow, /Publish Android 3\.0\.0 using the established signing identity/);
  assert.match(workflow, /Signer #1 certificate SHA-256 digest/);
});
