import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("movie and TV download buttons hand off to the profile-scoped My Downloads flow", async () => {
  const title = await readFile(new URL("../scripts/title.js", import.meta.url), "utf8");
  const titlePage = await readFile(new URL("../title.html", import.meta.url), "utf8");
  const offline = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const offlinePage = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const preload = await readFile(new URL("../desktop/preload.cjs", import.meta.url), "utf8");

  assert.match(title, /vivid:pending-desktop-download/);
  assert.match(title, /sessionStorage\.setItem\("vivid:pending-desktop-download"/);
  assert.match(title, /window\.location\.assign\("my-downloads\.html"\)/);
  assert.match(title, /media_type: media\.media_type === "tv" \? "tv" : "movie"/);
  assert.match(title, /seasons: media\.media_type === "tv"/);
  assert.doesNotMatch(title, /browser-webtorrent-provider|vividDownloadRequest|startVividGopeedDownload|startBrowserDownloadFallback|\/api\/downloads\/(?:service|direct)/);
  assert.doesNotMatch(title, /vivid-title-download-modal|Finding available versions|We’ll handle the rest|window\.vividDownloads\.search/);
  assert.match(titlePage, /id="title-download"/);
  assert.match(titlePage, /title-native-offline-handoff-1/);
  assert.doesNotMatch(titlePage, /vivid-title-download(?:-premium)?\.css/);

  const bootstrapIndex = offline.indexOf("await bootstrapDesktopProfile()");
  const pendingIndex = offline.indexOf('sessionStorage.getItem("vivid:pending-desktop-download")');
  assert.ok(bootstrapIndex >= 0 && pendingIndex > bootstrapIndex, "pending movie search must wait for profile initialization");
  assert.match(offline, /await engine\.setOwner\(owner\)/);
  assert.match(offline, /desktopProfileSwitchTask\.then\(run, run\)/);
  assert.match(offline, /await searchTitle\(request\)/);
  assert.match(offline, /async function searchTitle\(media\)/);
  assert.match(offline, /const rows=await engine\.search\(query\)/);
  assert.match(offline, /await engine\.start\(result,mediaForResult\)/);
  assert.match(offline, /requireDesktopProfileReady/);
  assert.doesNotMatch(offline, /document\.body\.inert/);
  assert.match(offlinePage, /desktop-search-form/);
  assert.match(offlinePage, /desktop-series-picker/);
  assert.match(offlinePage, /desktop-season-select/);
  assert.match(offlinePage, /desktop-episodes/);

  assert.match(preload, /if \(location\.hostname === "localhost"\)/);
  assert.match(preload, /exposeInMainWorld\("vividDownloads"/);
  assert.match(preload, /setOwner: ownerId/);
  assert.match(preload, /search: query/);
  assert.match(preload, /start: \(result, media\)/);
});

test("Windows offline library retains both download engines, players and playback controls", async () => {
  const main = await readFile(new URL("../desktop/main.cjs", import.meta.url), "utf8");
  const mediaProtocol = await readFile(new URL("../desktop/media-protocol.cjs", import.meta.url), "utf8");
  const engine = await readFile(new URL("../desktop/download-engine.cjs", import.meta.url), "utf8");
  const offline = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const preload = await readFile(new URL("../desktop/preload.cjs", import.meta.url), "utf8");

  assert.match(main, /configureDownloadEngine\(\)/);
  assert.match(main, /vivid-download-media-url/);
  assert.match(main, /vivid-playback-position-get/);
  assert.match(main, /vivid-media/);
  assert.match(main, /protocol\.handle\("vivid-media"/);
  assert.match(main, /createMediaResponse/);
  assert.match(mediaProtocol, /Readable\.toWeb/);
  assert.match(mediaProtocol, /Accept-Ranges/);

  assert.match(engine, /TorrentSearchApi\.enablePublicProviders/);
  assert.match(engine, /new WebTorrent\(\)/);
  assert.doesNotMatch(engine, /new WebTorrent\(\{\s*uploadLimit:\s*0/);
  assert.match(engine, /this\.client\.add\(torrentSource, \{ path: jobPath, uploads: 0, announce: FALLBACK_TRACKERS \}\)/);
  assert.match(engine, /vivid-downloads\.json/);
  assert.match(engine, /destroyStore: false/);
  assert.match(engine, /action === "resume"/);
  assert.match(engine, /rescanFiles/);
  assert.match(engine, /job\.files/);
  assert.match(engine, /episodeTitle: safeText\(media\.episodeTitle, 180\)/);
  assert.match(engine, /needsRescan/);
  assert.match(engine, /playbackPositions/);

  assert.match(offline, /function episodeMarkup\(job\)/);
  assert.match(offline, /Promise\.allSettled\(pending\.map\(item=>engine\.start/);
  assert.match(offline, /loadSeriesSeason/);
  assert.match(offline, /searchSelectedEpisodes/);
  assert.match(offline, /engine\.openDownloadTranscode\(job\.id,fileIndex\)/);
  assert.match(offline, /engine\.openLocalTranscode\(\)/);
  assert.match(offline, /engine\.openNativePlayerDownload\(job\.id,index\)/);
  assert.match(offline, /engine\.getPlaybackPosition/);
  assert.match(offline, /engine\.setPlaybackPosition/);
  assert.match(offline, /data-action="pause"/);
  assert.match(offline, /data-action="resume"/);
  assert.match(offline, /offline-play-toggle/);
  assert.match(offline, /offline-seek/);
  assert.match(offline, /offline-fullscreen/);
  assert.match(offline, /offline-speed/);
  assert.match(offline, /play-file/);

  assert.match(preload, /openDownloadTranscode/);
  assert.match(preload, /openLocalTranscode/);
  assert.match(preload, /openNativePlayerDownload/);
  assert.match(preload, /openNativePlayerLocal/);
  assert.match(main, /vivid-transcode-open-download/);
  assert.match(main, /vivid-transcode-open-local/);
});

test("title renderer stays independent of Firebase startup and hosted download providers", async () => {
  const title = await readFile(new URL("../scripts/title.js", import.meta.url), "utf8");
  const page = await readFile(new URL("../title.html", import.meta.url), "utf8");
  assert.doesNotMatch(title, /^import\s+\{\s*auth\s*\}\s+from\s+["']\.\/firebase\.js["'];/m);
  assert.doesNotMatch(title, /browser-webtorrent-provider|vividDownloadRequest|\/api\/downloads\/(?:service|direct)/);
  assert.match(title, /vivid:pending-desktop-download/);
  assert.match(page, /title-native-offline-handoff-1/);
});
