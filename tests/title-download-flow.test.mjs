import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Android transfer engine is retired while Windows downloads and local playback remain", async () => {
  const androidRepository = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/data/download/NativeDownloadRepository.kt", import.meta.url), "utf8");
  const androidDownloads = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/ui/NativeDownloadsScreen.kt", import.meta.url), "utf8");
  const androidHybrid = await readFile(new URL("../android-native/app/src/main/kotlin/com/vividcinema/app/ui/HybridVividApp.kt", import.meta.url), "utf8");
  const manifest = await readFile(new URL("../android-native/app/src/main/AndroidManifest.xml", import.meta.url), "utf8");
  const desktopEngine = await readFile(new URL("../desktop/download-engine.cjs", import.meta.url), "utf8");
  const desktopMain = await readFile(new URL("../desktop/main.cjs", import.meta.url), "utf8");

  assert.match(androidRepository, /Compatibility boundary only/);
  assert.match(androidRepository, /DOWNLOADS_DISABLED_MESSAGE/);
  assert.match(androidRepository, /private fun unavailable\(\): Nothing/);
  assert.match(androidDownloads, /Open an offline video/);
  assert.match(androidDownloads, /ExoPlayer\.Builder/);
  assert.match(androidHybrid, /NATIVE_EARLY_DOWNLOAD_GUARD/);
  assert.match(androidHybrid, /Android downloads are temporarily paused/);
  assert.doesNotMatch(manifest, /NativeTorrentTransferService|NativeTorrentTransferJobService|FOREGROUND_SERVICE_DATA_SYNC|RUN_USER_INITIATED_JOBS/);
  assert.doesNotMatch(androidRepository, /WorkManager|libtorrent4j|TorrentSearchApi|DownloadManager/);

  // Android cleanup must not remove or alter the independent Windows transfer engine.
  assert.match(desktopEngine, /new WebTorrent\(\)/);
  assert.match(desktopMain, /configureDownloadEngine\(\)/);
});
