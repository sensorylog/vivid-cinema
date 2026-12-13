import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

test("Android keeps approved in-app ads but disables click-triggered popunders",async()=>{
 const advertising=await readFile(new URL("../scripts/advertising.js",import.meta.url),"utf8");
 const main=await readFile(new URL("../android-native/app/src/main/java/com/vividcinema/app/MainActivity.kt",import.meta.url),"utf8");
 assert.match(advertising,/createNativePlacements\(\)/);
 assert.match(advertising,/loadSocialBar\(\)/);
 assert.match(advertising,/VividCinemaAndroid\/i\.test\(navigator\.userAgent\)\) return/);
 assert.doesNotMatch(advertising,/native Android app is ad-free/);
 assert.doesNotMatch(main,/ADVERTISING_MODULES/);
 assert.doesNotMatch(main,/return emptyResponse\("text\/javascript"\)/);
 assert.match(main,/if \(!request\.hasGesture\(\)\) return true/);
 assert.match(main,/if \(uri\.isAdvertisingHost\(\)\) return true/);
});

test("native Downloads separates Movies and Series and supports complete library management",async()=>{
 const native=await readFile(new URL("../scripts/downloads/native-android.js",import.meta.url),"utf8");
 const model=await readFile(new URL("../scripts/downloads/native-downloads-model.js",import.meta.url),"utf8");
 const css=await readFile(new URL("../styles/native-downloads.css",import.meta.url),"utf8");
 for(const token of ["data-search","data-filter","data-sort","data-select-all","data-delete-selected","data-delete-completed","Watch offline","Try again","renderSeries","renderEpisode"])assert.ok(native.includes(token),"missing native downloads feature: "+token);
 assert.match(native,/setInterval\(\(\)=>void refresh\(\),3000\)/);
 assert.match(model,/groupNativeDownloads/);
 assert.match(model,/parseEpisodeCoordinate/);
 assert.match(css,/\.vivid-native-series-card/);
 assert.match(css,/\.vivid-native-movie-card/);
 assert.match(css,/prefers-reduced-motion/);
});

test("offline player persists resume position and offers next downloaded episode",async()=>{
 const player=await readFile(new URL("../android-native/app/src/main/java/com/vividcinema/app/download/VividOfflinePlayerActivity.kt",import.meta.url),"utf8");
 const order=await readFile(new URL("../android-native/app/src/main/java/com/vividcinema/app/download/OfflineEpisodeOrder.kt",import.meta.url),"utf8");
 assert.match(player,/useController = false/);
 assert.match(player,/private fun buildToolsBar\(\): FrameLayout/);
 assert.match(player,/private fun updateProgress\(\)/);
 assert.match(player,/private fun persistPosition\(force: Boolean\)/);
 assert.match(player,/resumePreferences\.edit\(\)\.putLong/);
 assert.match(player,/showTrackDialog\(C\.TRACK_TYPE_AUDIO/);
 assert.match(player,/showTrackDialog\(C\.TRACK_TYPE_TEXT/);
 assert.match(player,/resolveNextEpisode\(\)/);
 assert.match(player,/playNextEpisode\(\)/);
 assert.match(player,/DecoderMode\.FFMPEG/);
 assert.match(order,/data class OfflineEpisodeOrder/);
});

test("final Android release version and public workflow agree",async()=>{
 const gradle=await readFile(new URL("../android-native/app/build.gradle.kts",import.meta.url),"utf8");
 const workflow=await readFile(new URL("../.github/workflows/android-debug-apk.yml",import.meta.url),"utf8");
 assert.match(gradle,/versionCode = 3000004/);
 assert.match(gradle,/versionName = "3\.0\.4"/);
 assert.match(workflow,/android-v3\.0\.4/);
 assert.match(workflow,/Vivid Cinema Android 3\.0\.4/);
 assert.match(workflow,/Restore the established Vivid Cinema Android signing identity/);
 assert.match(workflow,/Vivid-Cinema-Debug\.keystore/);
 assert.match(workflow,/Publish Android 3\.0\.4 using the established signing identity/);
});


test("Android release bundles the final website performance improvements",async()=>{
 const appShell=await readFile(new URL("../scripts/app-shell.js",import.meta.url),"utf8");
 const atmosphere=await readFile(new URL("../scripts/atmosphere.js",import.meta.url),"utf8");
 const watch=await readFile(new URL("../scripts/watch.js",import.meta.url),"utf8");
 const worker=await readFile(new URL("../service-worker.js",import.meta.url),"utf8");
 assert.match(appShell,/data-vivid-deferred-stylesheet/);
 assert.match(atmosphere,/const stopRotation/);
 assert.match(atmosphere,/document\.addEventListener\("visibilitychange", syncRotation\)/);
 assert.match(watch,/watchRoomPlayerLayoutModulePromise/);
 assert.match(watch,/if \(typeof mountWatchRoomPlayerLayout === "function"\)/);
 assert.match(worker,/vivid-cinema-shell-v428/);
});
