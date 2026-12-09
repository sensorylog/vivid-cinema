import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Offline page exposes a native desktop download hub and local player", async () => {
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  assert.match(page, /data-vivid-page="downloads-library"/);
  assert.match(page, /scriptsNumber(source.seeds || 0) > 0 || Number(source.peers || 0) > 0/my-downloads\.js/);
  assert.match(page, /My <span>Downloads<\/span>/);
  assert.match(page, /desktop-search-form/);
  assert.match(page, /offline-player/);
  assert.match(page, /id="desktop-download-search" class="offline-desktop-search" hidden/);
});

test("browser offline storage adapters remain separate from the Windows desktop manager", async () => {
  const persistence = await readFile(new URL("../scripts/downloads/indexeddb-persistence.js", import.meta.url), "utf8");
  const browserAdapter = await readFile(new URL("../scripts/downloads/browser-direct-adapter.js", import.meta.url), "utf8");
  const playback = await readFile(new URL("../scripts/downloads/offline-playback.js", import.meta.url), "utf8");
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const bootstrap = await readFile(new URL("../scripts/my-downloads.js", import.meta.url), "utf8");
  const preload = await readFile(new URL("../desktop/preload.cjs", import.meta.url), "utf8");
  assert.match(persistence, /export function createIndexedDBPersistence/);
  assert.match(persistence, /ownerId/);
  assert.match(browserAdapter, /export function createBrowserDownloadAdapter/);
  assert.match(browserAdapter, /opfs:\\/\\/vivid-cinema-downloads/);
  assert.match(playback, /export function createOfflinePlaybackController/);
  assert.match(playback, /LOCAL_ASSET_URI/);
  assert.match(desktop, /engine\.setOwner\(owner\)/);
  assert.match(desktop, /vivid:profile-changed/);
  assert.match(desktop, /createTranscodePlayer/);
  assert.match(desktop, /Downloads are saved to your computer/);
  assert.match(bootstrap, /import\("\.\/downloads\/desktop-offline\.js\?windows-offline-hls-v8"\)/);
  assert.match(preload, /mediaUrl: \(id, fileIndex = 0\)/);
  assert.doesNotMatch(preload, /readFile|readFileSync/);
});

test("desktop downloads expose live transfer phases and accessible progress updates", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const engine = await readFile(new URL("../desktop/download-engine.cjs", import.meta.url), "utf8");
  assert.match(engine, /statusTimer = setInterval/);
  assert.match(engine, /Waiting for peers/);
  assert.match(engine, /Finding peers and metadata/);
  assert.match(engine, /phase: job\.phase/);
  assert.match(desktop, /job\.status==="downloading"\) return "Downloading"/);
  assert.doesNotMatch(desktop, /No peers connected|peerState|discoveryDetail/);
  assert.match(desktop, /role="progressbar"/);
});

test("desktop release search is identity-gated and batches up to five unique movies or episodes", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  assert.ok(desktop.includes("matchesSelectedRelease(media,item)"));
  assert.ok(desktop.includes("batchQueue.length>=5"));
  assert.ok(desktop.includes("batchIdentity(item.media)===key"));
  assert.ok(desktop.includes("Promise.allSettled(pending.map(item=>engine.start"));
  assert.ok(desktop.includes("sessionStorage.setItem(BATCH_KEY"));
  assert.ok(desktop.includes("function transferText(job)"));
  assert.ok(desktop.includes("Number(job.peers)"));
  assert.ok(desktop.includes("Number(b.seeds)||0)-(Number(a.seeds)||0)"));
  assert.ok(desktop.includes(" seeds · '+Math.max(0,Number(item.peers)||0)+' peers"));
  assert.match(page, /id="desktop-add-selected"/);
  assert.match(page, /id="desktop-batch-queue"/);
  assert.ok(desktop.includes("if(!currentMedia){setMessage("));
  assert.ok(desktop.includes("Your batch stays here while you choose other titles."));
});

test("desktop search result button leaves Starting state after the start request settles", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  assert.match(desktop, /finally\s*\{[\s\S]*button\.disabled=false;button\.textContent="Download"/);
});

test("desktop torrent diagnostics expose tracker, DHT, peer and warning events", async () => {
  const engine = await readFile(new URL("../desktop/download-engine.cjs", import.meta.url), "utf8");
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  assert.match(engine, /torrent\.on\("trackerAnnounce"/);
  assert.match(engine, /torrent\.on\("dhtAnnounce"/);
  assert.match(engine, /torrent\.on\("noPeers"/);
  assert.match(engine, /torrent\.on\("warning"/);
  assert.match(engine, /client\.on\("error"/);
  assert.match(engine, /dhtListening: Boolean\(this\.client\?\.dht && this\.client\.dht\.listening\)/);
  assert.doesNotMatch(desktop, /discoveryDetail|discovery\.lastWarning|lastNoPeerSource/);
  assert.match(engine, /lastWarning/);
});

test("failed movie and episode downloads show their actual recovery reason", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const styles = await readFile(new URL("../styles/my-downloads.css", import.meta.url), "utf8");
  assert.match(desktop, /function errorMarkup\(job\)/);
  assert.match(desktop, /job\.status!==\"failed\"\|\|!job\.error/);
  assert.ok(desktop.includes("progressMarkup(job)+transferMarkup(job)+errorMarkup(job)+fileMarkup(job)"));
  assert.match(styles, /\.offline-job-error/);
});

test("desktop download list removes cancelled jobs and search keeps peer-only releases", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const engine = await readFile(new URL("../desktop/download-engine.cjs", import.meta.url), "utf8");
  assert.match(desktop, /status!=="cancelled"/);
  assert.match(desktop, /payload\.status==="cancelled"\|\|payload\.removed/);
  assert.doesNotMatch(desktop, /Number\(item\.peers\|\|0\).*peers|seeders/);
  assert.match(engine, /Number\(x\.seeds \|\| 0\) > 0 \|\| Number\(x\.peers \|\| 0\) > 0/);
  assert.match(engine, /announce: FALLBACK_TRACKERS/);
  assert.match(engine, /this\.jobs\.delete\(job\.id\)/);
});


test("desktop player fullscreen uses a viewport flex layout and reflects fullscreen state", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../styles/my-downloads.css", import.meta.url), "utf8");
  assert.match(desktop, /function syncFullscreenButton\(\)/);
  assert.match(desktop, /section\.requestFullscreen/);
  assert.match(desktop, /section\.webkitRequestFullscreen/);
  assert.match(desktop, /document\.webkitExitFullscreen/);
  assert.match(desktop, /document\.addEventListener\("fullscreenchange"/);
  assert.match(css, /\.offline-player-section:fullscreen\s*\{[^}]*display:\s*flex/s);
});

test("torrent progress events are coalesced instead of rebuilding the library on every event", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  assert.match(desktop, /function scheduleProgressRender\(\)/);
  assert.match(desktop, /\},300\)/);
  assert.match(desktop, /engine\.onProgress\(payload=>\{[\s\S]*?scheduleProgressRender\(\);[\s\S]*?\}\);/);
});


test("offline player fullscreen fills the viewport and floats controls over the video", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../styles/my-downloads.css", import.meta.url), "utf8");
  assert.match(desktop, /function currentFullscreenElement\(\)/);
  assert.match(desktop, /webkitRequestFullscreen/);
  assert.match(desktop, /\},2200\)/);
  assert.ok(desktop.includes("setTimeout(hidePlayerControlsNow,280)"));
  assert.match(css, /\.offline-player-section:fullscreen\s*\{[\s\S]*?height:\s*100dvh/);
  assert.match(css, /\.offline-player-section:fullscreen video\s*\{[\s\S]*?position:\s*absolute[\s\S]*?height:\s*100%/);
  assert.match(css, /\.offline-player-section:fullscreen \.offline-custom-controls\s*\{[\s\S]*?position:\s*absolute/);
  assert.match(css, /\.offline-player-section:fullscreen\.controls-hidden \.offline-custom-controls/);
});


test("MKV playback selects a default audio track and reports decoder failures", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  assert.match(desktop, /function audioTrackLabel\(track,index\)/);
  assert.match(desktop, /choosePreferredTrack\(tracks,currentPlaybackPreferences\.audioTrackLanguage\|\|currentPlaybackPreferences\.audioLanguage\)/);
  assert.match(desktop, /if\(selectedIndex<0\)selectedIndex=0;/);
  assert.match(desktop, /tracks\[index\]\.enabled=index===selectedIndex/);
  assert.match(desktop, /function describePlaybackError\(\)/);
  assert.match(desktop, /code===3/);
  assert.match(desktop, /code===4/);
  assert.doesNotMatch(desktop, /webkitAudioDecodedByteCount/);
  assert.match(desktop, /select\.value=String\(selectedIndex\)/);
  assert.match(desktop, /player\.addEventListener\("canplay",refreshAudioTracks\)/);
});


test("fullscreen uses only Vivid overlay controls and pointer movement can hide them", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../styles/my-downloads.css", import.meta.url), "utf8");
  assert.match(desktop, /player\.controls=!active/);
  assert.match(desktop, /function hasKeyboardFocusedPlayerControl\(\)/);
  assert.match(desktop, /controlsHideTimer=setTimeout\(\(\)=>\{\s*hidePlayerControlsNow\(\);/);
  assert.ok(desktop.includes("setTimeout(hidePlayerControlsNow,280)"));
  assert.doesNotMatch(desktop, /!section.matches/);
  assert.match(css, /\.offline-player-section:fullscreen\.controls-hidden \.offline-custom-controls\s*\{[\s\S]*?visibility:\s*hidden/);
});

test("Windows player runtime and stylesheet have cache-busting URLs", async () => {
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const script = await readFile(new URL("../scripts/my-downloads.js", import.meta.url), "utf8");
  const worker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");
  assert.match(page, /my-downloads\.css\?v=offline-cinema-phase3-1/);
  assert.match(script, /desktop-offline\.js\?windows-offline-hls-v8/);
  assert.match(worker, /vivid-cinema-shell-v\d+/);
  assert.match(worker, /desktop-offline\.js\?windows-offline-hls-v8/);
  assert.match(worker, /my-downloads\.css\?v=offline-cinema-phase3-1/);
});

test("offline library filters movies, sorts saved media, and reports on-device storage", async () => {
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const styles = await readFile(new URL("../styles/my-downloads.css", import.meta.url), "utf8");
  assert.match(page, /id="offline-storage"/);
  assert.match(page, /data-library-filter="movies"/);
  assert.match(page, /id="offline-library-sort"/);
  assert.match(page, /option value="recent"/);
  assert.match(page, /option value="title"/);
  assert.match(page, /option value="largest"/);
  assert.match(desktop, /libraryFilter==="movies"/);
  assert.match(desktop, /librarySort==="title"/);
  assert.match(desktop, /librarySort==="largest"/);
  assert.match(desktop, /byId\("offline-storage"\)\.textContent=bytes\(savedBytes\)/);
  assert.match(desktop, /files\.reduce\(\(fileSum,file\)=>fileSum\+Math\.max\(0,Number\(file\.size\)\|\|0\),0\)/);
  assert.match(desktop, /files\.length\+\' playable files · \'\+bytes\(total\)/);
  assert.match(styles, /offline-library-sort/);
  assert.match(styles, /offline-file-meta/);
});


test("offline redesign provides title details, season grouping and continue watching", async () => {
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const styles = await readFile(new URL("../styles/my-downloads.css", import.meta.url), "utf8");
  assert.match(page, /offline-title-dialog/);
  assert.match(page, /offline-continue-section/);
  assert.match(desktop, /async function showTitleDetails\(job\)/);
  assert.match(desktop, /offline-season-group/);
  assert.match(desktop, /async function renderContinueWatching\(\)/);
  assert.match(desktop, /offline-continue-list\"\)\.addEventListener\(\"click\"/);
  assert.match(desktop, /engine\.getPlaybackPosition\(job\.id,0\)/);
  assert.match(styles, /\.offline-title-dialog/);
  assert.match(styles, /\.offline-continue-card/);
});

test("offline redesign cache is versioned and precaches the active stylesheet", async () => {
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const worker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");
  assert.match(page, /my-downloads\.css\?v=offline-cinema-phase3-1/);
  assert.match(worker, /vivid-cinema-shell-v\d+/);
  assert.match(worker, /my-downloads\.css\?v=offline-cinema-phase3-1/);
});

test("My Downloads uses a clear discover, playback and offline-library hierarchy", async () => {
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const styles = await readFile(new URL("../styles/my-downloads.css", import.meta.url), "utf8");
  assert.match(page, /id="desktop-search-heading">Find something to save/);
  assert.match(page, /class="offline-summary-grid"/);
  assert.match(page, /class="offline-player-settings"/);
  assert.match(page, /class="offline-library-tools-heading"/);
  assert.match(styles, /\.offline-search-form/);
  assert.match(styles, /\.offline-player-settings-grid/);
  assert.match(styles, /\.offline-summary-grid/);
  assert.match(styles, /\.offline-job\{/);
  assert.match(styles, /@media\(max-width:720px\)/);
});


test("Windows offline library renders before loading the optional HLS compatibility runtime", async () => {
  const bootstrap = await readFile(new URL("../scripts/my-downloads.js", import.meta.url), "utf8");
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const transcode = await readFile(new URL("../scripts/downloads/transcode-player.js", import.meta.url), "utf8");
  assert.match(bootstrap, /if \(window\.vividDownloads\?\.available\) \{[\s\S]*?import\("\.\/downloads\/desktop-offline\.js\?windows-offline-hls-v8"\)/);
  assert.match(bootstrap, /\} else \{\s*await loadHlsRuntime\(\)/);
  assert.match(transcode, /function prepare\(\)/);
  assert.match(transcode, /async function load\(session\)/);
  assert.match(desktop, /transcodePlayer\.prepare\(\)/);
});

test("completed Windows downloads open directly before the FFmpeg compatibility fallback", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  assert.match(desktop, /async function startCompatibilityPlayback\(job,fileIndex,request\)/);
  assert.match(desktop, /const mediaUrl=await engine\.mediaUrl\(job\.id,fileIndex\)/);
  assert.match(desktop, /player\.src=mediaUrl;player\.load\(\)/);
  assert.match(desktop, /engine\.openDownloadTranscode\(job\.id,fileIndex\)/);
  assert.match(desktop, /nativeFallbackTimer=window\.setTimeout/);
  assert.match(page, /id="offline-player-loading"/);
});

test("poster enrichment patches existing cards without rebuilding the scrolling library", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  assert.match(desktop, /function patchPosterArtwork\(media,poster\)/);
  assert.match(desktop, /patchPosterArtwork\(media,poster\)/);
  assert.doesNotMatch(desktop, /if\(changed\)render\(\)/);
});


test("Windows offline playback does not start torrent discovery until a download action", async () => {
  const main = await readFile(new URL("../desktop/main.cjs", import.meta.url), "utf8");
  const engine = await readFile(new URL("../desktop/download-engine.cjs", import.meta.url), "utf8");
  assert.match(main, /new DesktopDownloadEngine\(\{[^}]*deferTorrentClient: true/);
  assert.match(engine, /if \(!this\.deferTorrentClient\) this\.createClient\(\)/);
  assert.match(engine, /function getTorrentSearchApi\(\)/);
  assert.doesNotMatch(engine.slice(0, engine.indexOf("class DesktopDownloadEngine")), /require\(["']webtorrent["']\)/);
});

test("FFmpeg compatibility startup prioritises first video segment over subtitle extraction", async () => {
  const engine = await readFile(new URL("../desktop/local-transcode-engine.cjs", import.meta.url), "utf8");
  const firstSegment = engine.indexOf('waitForFile(path.join(directory, "segment_00000.ts")');
  const subtitleSpawn = engine.indexOf('const subtitleChild = spawn(this.ffmpegPath');
  assert.ok(firstSegment >= 0 && subtitleSpawn > firstSegment);
  assert.match(engine, /"-hls_time", "2"/);
});



test("Phase 3 offline library separates active and saved shelves and renders progressively", async () => {
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const styles = await readFile(new URL("../styles/my-downloads.css", import.meta.url), "utf8");
  assert.match(page, /id="offline-library-load-more"/);
  assert.match(desktop, /let libraryVisibleCount=24/);
  assert.match(desktop, /const activeEntries=entries\.filter\(entry=>entry\.active\)/);
  assert.match(desktop, /const savedEntries=entries\.filter\(entry=>!entry\.active\)/);
  assert.match(desktop, /section\("In progress"/);
  assert.match(desktop, /section\("Saved to your device"/);
  assert.match(desktop, /libraryVisibleCount\+24/);
  assert.match(styles, /\.offline-library-shelf/);
  assert.match(styles, /\.offline-library-load-more/);
});


test("mixed-status series episodes are assigned to their correct library shelves", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  assert.match(source, /const shelf=job\.status==="completed" \? "saved" : "active"/);
  assert.match(source, /String\(media\.id\|\|media\.title\|\|job\.title\)\.toLowerCase\(\)\+":"\+shelf/);
});


test("season episode rows are created only when a collapsed season is opened", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  assert.match(desktop, /const expandedSeasonKeys=new Set\(\)/);
  assert.match(desktop, /const episodeRows=expanded\?episodes\.map\(episodeMarkup\)\.join\(""\):""/);
  assert.match(desktop, /data-job-ids=/);
  assert.match(desktop, /const summary=event\.target\.closest\("\.offline-season-group > summary"\)/);
  assert.match(desktop, /container\.innerHTML=ids\.map\(id=>jobs\.find/);
});
