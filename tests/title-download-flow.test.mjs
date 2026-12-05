import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("title download action opens the native Vivid Offline library", async () => {
  const script = await readFile(new URL("../scripts/title.js", import.meta.url), "utf8");
  const main = await readFile(new URL("../desktop/main.cjs", import.meta.url), "utf8");
  const mediaProtocol = await readFile(new URL("../desktop/media-protocol.cjs", import.meta.url), "utf8");
  const preload = await readFile(new URL("../desktop/preload.cjs", import.meta.url), "utf8");
  const engine = await readFile(new URL("../desktop/download-engine.cjs", import.meta.url), "utf8");
  const offline = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const shell = await readFile(new URL("../scripts/app-shell.js", import.meta.url), "utf8");
  const pwa = await readFile(new URL("../scripts/pwa.js", import.meta.url), "utf8");
  const nativeGradle = await readFile(new URL("../android-native/app/build.gradle.kts", import.meta.url), "utf8");
  const hybrid = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/ui/HybridVividApp.kt", import.meta.url), "utf8");
  const activity = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/MainActivity.kt", import.meta.url), "utf8");
  const homePage = await readFile(new URL("../home.html", import.meta.url), "utf8");
  const titlePage = await readFile(new URL("../title.html", import.meta.url), "utf8");
  const watchPage = await readFile(new URL("../watch.html", import.meta.url), "utf8");
  const nativeCss = await readFile(new URL("../styles/vivid-native-app.css", import.meta.url), "utf8");
  const nativeTorrentEngine = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/data/download/NativeTorrentEngine.kt", import.meta.url), "utf8");
  const nativeTransferService = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/data/download/NativeTorrentTransferService.kt", import.meta.url), "utf8");
  const nativeTransferJobService = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/data/download/NativeTorrentTransferJobService.kt", import.meta.url), "utf8");
  const nativeDownloadRepository = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/data/download/NativeDownloadRepository.kt", import.meta.url), "utf8");
  const nativeDiscovery = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/data/download/NativeTorrentDiscoveryRepository.kt", import.meta.url), "utf8");
  const nativeMatcher = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/data/download/TorrentReleaseMatcher.kt", import.meta.url), "utf8");
  const nativeTitleCss = await readFile(new URL("../styles/vivid-title-refresh.css", import.meta.url), "utf8");
  const nativeCinemaScreens = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/ui/CinemaScreens.kt", import.meta.url), "utf8");
  assert.match(script, /id="title-download"/);
  assert.match(script, /vivid:pending-desktop-download/);
  assert.match(script, /currentDetails\?\.seasons/);
  assert.match(script, /my-downloads\.html/);
  assert.match(script, /window\.__vividNativeOpenCurrentTitleDownload\(\)/);
  assert.ok(script.indexOf("window.__vividNativeOpenCurrentTitleDownload()") < script.indexOf("if (!window.vividDownloads?.available)"));
  assert.match(hybrid, /window\.__vividNativeOpenCurrentTitleDownload = function/);
  assert.match(nativeGradle, /commandLine\("npm", "run", "build:static"\)/, "APK build must generate the website from the same commit");
  assert.match(nativeGradle, /into\(nativeWebAssets\)/, "generated site files must be packaged as Android assets");
  assert.match(hybrid, /Search download links/);
  assert.match(hybrid, /getSharedPreferences\("vivid_native_entry"/);
  assert.match(hybrid, /onRenderProcessGone/);
  assert.match(hybrid, /Releasing a WebView is a view-lifecycle event, not a user/);
  assert.doesNotMatch(hybrid, /onRelease = \{ view ->[\s\S]*?webSession\.clear\(\)/);
  assert.match(hybrid, /webViewGeneration\.value \+= 1/);
  assert.match(hybrid, /key\(webViewGeneration\.value\)/);
  assert.match(nativeTorrentEngine, /Never allow an[\s\S]*?unexpected JNI\/native exception to escape/);
  assert.match(nativeTorrentEngine, /runCatching \{ candidate\.takeIf \{ it\.isValid \} \}/,
    "a stale native torrent handle must not escape its JNI failure boundary");
  assert.match(nativeTransferService, /runCatching \{ engine\.snapshots\(\) \}/,
    "the foreground transfer monitor must survive native status polling failures");
  assert.match(nativeTransferJobService, /runCatching \{ engine\.snapshots\(\)\.filter/,
    "the Android user-initiated transfer job must survive native status polling failures");
  assert.match(nativeTorrentEngine, /override fun alert\\([\\s\\S]*?synchronized\\(this@NativeTorrentEngine\\)/,
    "libtorrent alert callbacks must use the same engine monitor as UI and transfer-monitor JNI operations");
  for (const operation of ["selectFiles", "pause", "resume", "cancel", "delete", "pauseAll", "pauseAllForSystemStop"]) {
    assert.match(nativeTorrentEngine, new RegExp("@Synchronized\\s+fun " + operation + "\\("),
      "libtorrent operation " + operation + " must be serialized across alert, UI and monitor threads");
  }
  assert.match(nativeTorrentEngine, /Download is continuing; restart may need to recheck saved data/);
  assert.doesNotMatch(nativeTorrentEngine, /record\.status != "completed"\) record\.status = "failed"/);
  assert.match(hybrid, /getBoolean\("guest_entered", false\)/);
  assert.match(hybrid, /putBoolean\("guest_entered", true\)/);
  assert.match(hybrid, /putBoolean\("guest_entered", false\)/);
  assert.match(hybrid, /mutableStateOf\(if \(guestPreferences\.getBoolean\("guest_entered", false\)\) "home\.html" else null\)/);
  assert.match(hybrid, /var currentProfile = "device-local"/);
  assert.match(hybrid, /profileId\.value = DEVICE_DOWNLOAD_OWNER/);
  assert.match(script, /window\.Capacitor\?\.isNativePlatform/);
  assert.match(script, /window\.__vividNativeOpenCurrentTitleDownload/);
  assert.match(script, /Android owns its download flow/);
  assert.doesNotMatch(script, /function openTitleDownload\(\)[\s\S]*?vivid-download-modal/);
  assert.match(preload, /exposeInMainWorld\("vividDownloads"/);
  assert.match(preload, /mediaUrl:.*fileIndex/);
  assert.match(preload, /getPlaybackPosition/);
  assert.match(preload, /setPlaybackPosition/);
  assert.match(preload, /addEventListener\("offline"/);
  assert.match(main, /configureDownloadEngine\(\)/);
  assert.match(main, /vivid-download-media-url/);
  assert.match(main, /vivid-playback-position-get/);
  assert.match(main, /vivid-media/);
  assert.match(main, /protocol\.handle\("vivid-media"/);
  assert.match(main, /createMediaResponse/);
  assert.match(mediaProtocol, /Readable\.toWeb/);
  assert.match(mediaProtocol, /Accept-Ranges/);
  assert.match(main, /net\.isOnline\(\)/);
  assert.match(engine, /TorrentSearchApi\.enablePublicProviders/);
  assert.match(engine, /new WebTorrent\(\)/);
  assert.doesNotMatch(engine, /new WebTorrent\(\{\s*uploadLimit:\s*0/);
  assert.match(engine, /this\.client\.add\(job\.magnet, \{ path: jobPath, uploads: 0, announce: FALLBACK_TRACKERS \}\)/);
  assert.match(engine, /vivid-downloads\.json/);
  assert.match(engine, /destroyStore: false/);
  assert.match(engine, /action === "resume"/);
  assert.match(engine, /rescanFiles/);
  assert.match(engine, /job\.files/);
  assert.match(engine, /episodeTitle: safeText\(media\.episodeTitle, 180\)/);
  assert.match(offline, /episodeTitle:result\.episodeTitle/);
  assert.match(offline, /media\.episodeTitle\|\|job\.title/);
  assert.match(offline, /media\.title\|\|first\.title/);
  assert.match(offline, /function episodeMarkup\(job\)/);
  assert.match(engine, /needsRescan/);
  assert.match(engine, /playbackPositions/);
  assert.match(offline, /desktop-search-form/);
  assert.match(script, /year: String\(currentDetails\?\.release_date \|\| currentDetails\?\.first_air_date/);
  assert.match(offline, /matchesSelectedRelease/);
  assert.match(offline, /desktop-add-selected/);
  assert.match(offline, /Promise\.allSettled\(pending\.map\(item=>engine\.start/);
  assert.match(offline, /loadSeriesSeason/);
  assert.match(offline, /searchSelectedEpisodes/);
  assert.match(offline, /S\"\+String\(season\)\.padStart\(2,"0"\)\+"E\"/);
  assert.match(page, /desktop-series-picker/);
  assert.match(page, /desktop-season-select/);
  assert.match(page, /desktop-episodes/);
  assert.ok(shell.includes('search.href = "search.html"'));
  assert.ok(shell.includes("function syncMoreNavigation(nav, page)"));
  assert.match(hybrid, /Keep the WebView[\s\S]*?full available content size/);
  assert.match(hybrid, /classList\.add\("vivid-android-webview", "vivid-native-app"\)/);
  assert.match(hybrid, /window\.vividProfileGateReady !== true/);
  assert.match(hybrid, /vivid:profile-gate-ready/);
  assert.match(hybrid, /sessionSyncSequence/);
  assert.match(hybrid, /DEVICE_DOWNLOAD_OWNER = "device-local"/);
  assert.match(hybrid, /var currentProfile = "device-local"/);
  assert.doesNotMatch(hybrid, /Sign in and choose a Vivid profile first/);
  assert.doesNotMatch(hybrid, /Sign in and choose a Vivid profile before downloading/);
  assert.doesNotMatch(hybrid, /WindowInsets\.safeContent|windowInsetsPadding/);
  assert.match(activity, /setDecorFitsSystemWindows\(window, true\)/, "Android must reserve system-bar space instead of drawing the WebView underneath the phone navigation");
  for (const page of [homePage, titlePage, watchPage]) {
    assert.match(page, /name=["']viewport["'] content=["']width=device-width,initial-scale=1,viewport-fit=cover["']/);
  }
  assert.match(hybrid, /AndroidView\([\s\S]*?modifier = Modifier\.fillMaxSize\(\)/);
  assert.match(hybrid, /useWideViewPort = true/);
  assert.doesNotMatch(hybrid, /portalNativeOverlays|appendChild\(panel\).*root/);
  assert.match(hybrid, /className = "vivid-download-modal"/);
  assert.match(hybrid, /"openDownloads" -> \{\s*showDownloads\.value = true/);
  assert.match(hybrid, /val activeProfile = profileId\.value \?: DEVICE_DOWNLOAD_OWNER/);
  assert.match(hybrid, /className = "vivid-download-dialog"/);
  assert.match(hybrid, /--vivid-native-viewport-height/);
  assert.match(hybrid, /window\.visualViewport\.addEventListener\("resize"/);
  assert.match(hybrid, /context\.assets\.open\("vivid-native-app\.css"\)/);
  assert.match(hybrid, /__VIVID_NATIVE_APP__ = true/);
  assert.match(pwa, /window\.__VIVID_NATIVE_APP__ === true/);
  assert.match(hybrid, /context\.assets\.open\("vivid-native-app\.css"\)/);
  assert.match(hybrid, /nativeAppStylesScript/);
  assert.match(nativeGradle, /copyNativeWebStyles/);
  assert.match(nativeGradle, /vivid-native-app\.css/);
  assert.match(hybrid, /this\.post \{ this\.evaluateJavascript\(nativeInsetsScript, null\) \}/);
  assert.match(hybrid, /resources\.displayMetrics\.density/);
  assert.match(hybrid, /safe\.top \/ density\)\.roundToInt\(\)/);
  assert.match(hybrid, /var layoutHeight = Math\.max\(/);
  assert.match(hybrid, /visualHeight >= layoutHeight \* 0\.45/);
  assert.match(hybrid, /height:var\(--vivid-native-viewport-height,100dvh\)/);
  assert.match(hybrid, /min-height:0!important/);
  assert.match(hybrid, /Only the native release picker is styled here/);

  assert.match(hybrid, /\.vivid-download-dialog\{box-sizing:border-box!important;width:min\(520px,calc\(100vw - 32px\)\)!important/);
  for (const selector of [".vivid-achievement-overlay", ".vivid-achievement-dialog", ".achievement-detail-dialog", ".vivid-onboarding-modal", ".vivid-search-dialog", ".vivid-trailer-modal", ".vivid-quick-actions-backdrop", ".vivid-news-reader", ".vivid-player-overlay", ".vivid-release-popover", ".vivid-release-alert-list", ".vivid-native-more-menu"]) {
    assert.ok(nativeCss.includes(selector), "Missing native temporary-window rule: " + selector);
  }



  assert.ok(hybrid.includes('].join("\\n");'));
  assert.match(hybrid, /ViewCompat\.setOnApplyWindowInsetsListener\(this\) \{ view, insets ->/);
  assert.match(hybrid, /rendererCrashCount\.value <= 1/);
  assert.match(hybrid, /view\.destroy\(\)/);
  assert.match(hybrid, /statusMessage/);
  assert.match(hybrid, /searchResult\.message/);
  assert.match(hybrid, /all:initial;position:fixed;display:block;box-sizing:border-box/);
  assert.match(hybrid, /overflow-wrap:anywhere/);
  assert.match(nativeTitleCss, /\.vivid-download-modal\{position:fixed;inset:0;z-index:10000;display:grid;place-items:center/);
  assert.match(nativeCinemaScreens, /availableOfflineReleases\(contentId, profile\.id, displayTitle, title\.isAnime\)/);
  assert.match(nativeDiscovery, /isAnime -> Category\.ANIME/);
  assert.match(nativeDiscovery, /if \(!isAnime && tmdbId != null\)/);
  assert.match(hybrid, /payload\.optBoolean\("isAnime", false\)/);
  assert.match(hybrid, /isAnime:params\.get\("anime"\) === "1"/);
  assert.match(nativeDiscovery, /providerResults\(cancelOnComplete = false\)/);
  assert.match(nativeDiscovery, /DnsOverHttps\.Builder\(\)/);
  assert.match(nativeDiscovery, /withTimeoutOrNull\(30_000\)/);
  assert.match(nativeDiscovery, /Reachable providers returned no releases/);
  assert.match(nativeDiscovery, /lookupImdbId\(mediaType, it\)/);
  assert.match(nativeDiscovery, /providersChecked = providerResults\.size/);
  assert.match(nativeCinemaScreens, /releaseId\.startsWith\("discovered:"\)/);
  assert.match(nativeCinemaScreens, /downloads\.enqueueDiscoveredTorrent\(contentId, profile\.id, releaseId, displayTitle\)/);
  assert.match(nativeCinemaScreens, /searchResult\.releases/);
  assert.match(nativeCinemaScreens, /searchResult\.message/);
  assert.doesNotMatch(nativeCinemaScreens, /No approved offline releases/);
  assert.doesNotMatch(nativeDiscovery, /torrent\.seeds > 0 \|\| torrent\.peers > 0/);
  assert.match(nativeMatcher, /if \(season == null\) return episode == null/);
  assert.match(nativeMatcher, /season == null/);
  assert.match(nativeMatcher, /filterNot \{ it in articles \}/);
  assert.match(hybrid, /vivid-native-viewport-fixes/);
  assert.match(hybrid, /search\.textContent = "Search download links"/);
  assert.match(nativeDownloadRepository, /internal suspend fun availableOfflineReleases/);
  assert.match(nativeDownloadRepository, /locallyDiscovered = true/);
  assert.match(nativeTorrentEngine, /source\.locallyDiscovered \|\|/);
  assert.doesNotMatch(hybrid, /Sign in and choose a Vivid profile/);
  assert.match(hybrid, /document\.body\.appendChild\(overlay\)/);
  assert.match(nativeCss, /html\.vivid-native-app \.vivid-native-more-menu/);
  assert.doesNotMatch(hybrid, /vivid-native-downloads|data-vivid-native-downloads-link/);
  assert.match(offline, /engine\.openDownloadTranscode\(job\.id,fileIndex\)/);
  assert.match(offline, /engine\.openLocalTranscode\(\)/);
  assert.match(preload, /openDownloadTranscode/);
  assert.match(preload, /openLocalTranscode/);
  assert.match(main, /vivid-transcode-open-download/);
  assert.match(main, /vivid-transcode-open-local/);
  assert.match(offline, /data-action="pause"/);
  assert.match(offline, /data-action="resume"/);
  assert.match(offline, /offline-play-toggle/);
  assert.match(offline, /offline-seek/);
  assert.match(offline, /offline-fullscreen/);
  assert.match(offline, /offline-speed/);
  assert.match(offline, /play-file/);
  assert.match(offline, /engine\.getPlaybackPosition/);
  assert.match(offline, /engine\.setPlaybackPosition/);
  assert.match(page, /desktop-search-form/);
  assert.match(page, /offline-player/);
  assert.doesNotMatch(script, /Internet Archive|archive\.org|Wikimedia|wikimedia\.org/i);

  // Android 16 WebView overlay selectors must be present as literal CSS selectors.
  for (const selector of [
    ".vivid-search-dialog", ".vivid-trailer-modal", ".vivid-quick-actions-backdrop",
    ".vivid-news-reader", ".vivid-player-overlay",
    ".vivid-search-window", ".vivid-news-reader-panel", ".vivid-player-dialog"
  ]) {
    assert.ok(nativeCss.includes(selector), `Missing Android WebView overlay selector in bundled stylesheet: ${selector}`);
  }
});

// Android viewport regression checks run before every downloadable test build.

// Build the downloadable Android test APK after regression checks pass.
