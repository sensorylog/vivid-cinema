import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("title download modal uses the existing profile-scoped Windows engine", async () => {
  const title = await readFile(new URL("../scripts/title.js", import.meta.url), "utf8");
  const titlePage = await readFile(new URL("../title.html", import.meta.url), "utf8");
  const modal = await readFile(new URL("../scripts/downloads/title-download-modal.js", import.meta.url), "utf8");
  const preload = await readFile(new URL("../desktop/preload.cjs", import.meta.url), "utf8");
  const engine = await readFile(new URL("../desktop/download-engine.cjs", import.meta.url), "utf8");

  assert.match(title, /import\("\.\/downloads\/title-download-modal\.js\?v=website-app-download-policy-v2"\)/);
  assert.match(title, /openTitleDownloadModal/);
  assert.match(titlePage, /vivid-title-download-premium\.css/);
  assert.match(modal, /initializeProfileFoundation\(user\)/);
  assert.match(modal, /isNativeAndroidDownloads/);
  assert.match(modal, /window\.VividNativeDownloads\.startTorrentDownload/);
  assert.match(modal, /window\.VividNativeDownloads\.startDownload/);
  assert.match(modal, /getActiveProfileId\(user\.uid\)/);
  assert.match(modal, /ownerSwitchQueue = promise\.catch/);
  assert.match(modal, /generation !== ownerGeneration/);
  assert.match(modal, /onAuthStateChanged\(auth/);
  assert.match(modal, /authStateInitialized/);
  assert.match(modal, /if \(activeModal\) closeModal\(\)/);
  assert.match(modal, /actionGeneration !== ownerGeneration/);
  assert.match(modal, /const owner = await prepareDesktopOwner\(\)/);
  assert.doesNotMatch(modal, /const owner = await ensureDesktopOwner\(\)/);
  assert.match(modal, /setOwner\(owner\)/);
  assert.match(modal, /window\.addEventListener\("vivid:profile-changed"/);
  assert.match(modal, /await prepareDesktopOwner\(\)/);
  assert.match(modal, /isTitleAllowed\(media\)/);
  assert.match(modal, /event\.key !== "Tab"/);
  assert.match(modal, /document\.activeElement === first/);
  assert.match(modal, /document\.activeElement === last/);
  assert.match(modal, /episodeRequest \+= 1/);
  assert.match(modal, /if \(seasonSelect\) seasonSelect\.disabled = true/);
  assert.match(modal, /if \(episodeSelect\) episodeSelect\.disabled = true/);
  assert.match(modal, /buildTitleDownloadQuery\(request\)/);
  assert.match(modal, /!seasonValue \|\| !episodeValue/);
  assert.match(modal, /matchesSelectedRelease\(searchMedia, item\)/);
  assert.match(modal, /window\.vividDownloads\.search\(query, searchMedia\)/);
  assert.match(preload, /search: \(query, media\)/);
  assert.match(engine, /filterVerifiedSearchEntries\(\[\.\.\.unique\.values\(\)\], media\)/);
  assert.match(modal, /window\.vividDownloads\.start\(result, downloadMedia\)/);
  assert.match(modal, /rankTitleDownloadResults\(results\)/);
  assert.doesNotMatch(modal, /item\.provider|item\.seeds|seeds<\/span>|Torrent source|Vivid source/);
  assert.match(modal, /item\.quality/);
  assert.match(modal, /item\.sizeLabel/);
  assert.match(modal, /data-show-all/);
  assert.doesNotMatch(modal, /browser-webtorrent-provider|new WebTorrent|startVividGopeedDownload/);
  assert.match(preload, /if \(location\.hostname === "localhost"\)/);
  assert.match(preload, /setOwner: ownerId/);
  assert.match(preload, /search: \(query, media\)/);
  assert.match(preload, /start: \(result, media\)/);
  assert.match(engine, /matchesSelectedRelease\(media, \{ title: safeText\(source\.title, 300\) \}\)/);
});

test("Windows and Android offline libraries keep their native platform adapters", async () => {
  const offline = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const androidOffline = await readFile(new URL("../scripts/downloads/native-android.js", import.meta.url), "utf8");
  const downloadsBootstrap = await readFile(new URL("../scripts/my-downloads.js", import.meta.url), "utf8");
  const downloadsPageStyles = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const offlinePage = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const main = await readFile(new URL("../desktop/main.cjs", import.meta.url), "utf8");
  const mediaProtocol = await readFile(new URL("../desktop/media-protocol.cjs", import.meta.url), "utf8");
  const engine = await readFile(new URL("../desktop/download-engine.cjs", import.meta.url), "utf8");
  const preload = await readFile(new URL("../desktop/preload.cjs", import.meta.url), "utf8");

  assert.match(offline, /await engine\.setOwner\(owner\)/);
  assert.match(downloadsBootstrap, /window\.VividNativeDownloads/);
  assert.match(downloadsBootstrap, /native-android\.js/);
  assert.match(downloadsPageStyles, /native-downloads\.css/);
  assert.match(androidOffline, /bridge\.getDownloads\(\)/);
  assert.match(androidOffline, /bridge\.playOffline\(item\.id\)/);
  assert.match(offline, /desktopProfileSwitchTask\.then\(run, run\)/);
  assert.match(offline, /requireDesktopProfileReady/);
  assert.match(offlinePage, /desktop-search-form/);
  assert.match(offlinePage, /desktop-series-picker/);
  assert.match(offlinePage, /desktop-season-select/);
  assert.match(offlinePage, /desktop-episodes/);
  assert.match(main, /configureDownloadEngine\(\)/);
  assert.match(main, /vivid-download-media-url/);
  assert.match(main, /protocol\.handle\("vivid-media"/);
  assert.match(mediaProtocol, /Readable\.toWeb/);
  assert.match(mediaProtocol, /Accept-Ranges/);
  assert.match(engine, /new WebTorrent\(\)/);
  assert.match(engine, /matchesSelectedRelease/);
  assert.match(engine, /playbackPositions/);
  assert.match(preload, /openNativePlayerDownload/);
  assert.match(preload, /openNativePlayerDownload/);
  assert.match(main, /vivid-native-player-open-download/);
});

test("title renderer keeps the download integration lazy and local", async () => {
  const title = await readFile(new URL("../scripts/title.js", import.meta.url), "utf8");
  const page = await readFile(new URL("../title.html", import.meta.url), "utf8");
  assert.doesNotMatch(title, /^import\s+\{\s*auth\s*\}\s+from\s+["']\.\/firebase\.js["'];/m);
  assert.match(title, /import\("\.\/downloads\/title-download-modal\.js\?v=website-app-download-policy-v2"\)/);
  assert.match(page, /title-fast-path-1/);
  assert.match(page, /vivid-title-download-premium\.css/);
});

test("website title downloads are redirected to both native apps", async () => {
  const modal = await readFile(new URL("../scripts/downloads/title-download-modal.js", import.meta.url), "utf8");
  assert.match(modal, /Downloads are currently available only in the Vivid Cinema Windows app\./);
});
