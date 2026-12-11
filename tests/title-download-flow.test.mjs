import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Android movie and episode downloads use the Reikai engine with Vivid authorization", async () => {
  const androidRepository = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/data/download/NativeDownloadRepository.kt", import.meta.url), "utf8");
  const androidStore = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/data/download/VividDownloadStore.kt", import.meta.url), "utf8");
  const androidService = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/data/download/VividDownloadService.kt", import.meta.url), "utf8");
  const androidDownloads = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/ui/NativeDownloadsScreen.kt", import.meta.url), "utf8");
  const cinemaScreens = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/ui/CinemaScreens.kt", import.meta.url), "utf8");
  const titleScript = await readFile(new URL("../scripts/title.js", import.meta.url), "utf8");
  const appShell = await readFile(new URL("../scripts/app-shell.js", import.meta.url), "utf8");
  const manifest = await readFile(new URL("../android-native/app/src/main/AndroidManifest.xml", import.meta.url), "utf8");
  const desktopEngine = await readFile(new URL("../desktop/download-engine.cjs", import.meta.url), "utf8");
  const desktopMain = await readFile(new URL("../desktop/main.cjs", import.meta.url), "utf8");

  assert.match(androidRepository, /authorizeOffline/);
  assert.match(androidRepository, /enqueueAuthorizedFile/);
  assert.match(androidRepository, /enqueueAuthorizedAdaptive/);
  assert.match(androidRepository, /authorize\(item\.meta\.grant\.contentId/);
  assert.match(androidStore, /DefaultDownloadIndex/);
  assert.match(androidStore, /DefaultDownloaderFactory/);
  assert.match(androidStore, /HlsPlaylistParser/);
  assert.match(androidStore, /DashManifestParser/);
  assert.match(androidStore, /CacheDataSource/);
  assert.match(androidStore, /allowedHosts/);
  assert.match(androidStore, /sourceExpiresAtEpochMs/);
  assert.match(androidService, /DownloadService/);
  assert.match(androidDownloads, /Download\.STATE_COMPLETED/);
  assert.match(androidDownloads, /repository\.resume/);
  assert.match(androidDownloads, /offlineMediaSourceFactory/);
  assert.match(cinemaScreens, /enqueueAuthorizedAdaptive/);
  assert.match(titleScript, /__vividNativeDownloadEpisode/);
  assert.match(titleScript, /vivid-episode-download/);
  assert.match(appShell, /notifyNativeDownloadSession/);
  assert.match(appShell, /onIdTokenChanged/);
  assert.match(androidRepository, /pauseAll\(\)/);
  assert.match(androidRepository, /recoveryMutex/);
  assert.match(cinemaScreens, /downloads\.restorePending/);
  assert.doesNotMatch(androidRepository, /enqueueAuthorizedTorrent|TorrentSearchApi|libtorrent4j/);
  assert.doesNotMatch(androidStore, /magnet:|libtorrent4j|torrent/i);
  assert.match(manifest, /VividDownloadService/);
  assert.match(manifest, /FOREGROUND_SERVICE_DATA_SYNC/);

  // Android changes must not touch the independent Windows transfer engine.
  assert.match(desktopEngine, /new WebTorrent\(\)/);
  assert.match(desktopMain, /configureDownloadEngine\(\)/);
});