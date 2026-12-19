import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Offline page exposes a native desktop download hub and local player", async () => {
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  assert.match(page, /data-vivid-page="downloads-library"/);
  assert.ok(page.includes("scripts/my-downloads.js"));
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
  assert.ok(browserAdapter.includes("vivid-cinema-downloads"));
  assert.match(playback, /export function createOfflinePlaybackController/);
  assert.match(playback, /LOCAL_ASSET_URI/);
  assert.match(desktop, /engine\.setOwner\(owner\)/);
  assert.match(desktop, /vivid:profile-changed/);
  assert.match(desktop, /engine\.openNativePlayerDownload/);
  assert.doesNotMatch(desktop, /createTranscodePlayer|startCompatibilityPlayback/);
  assert.match(desktop, /Downloads are saved to your computer/);
  assert.match(bootstrap, /import\("\.\/downloads\/desktop-offline\.js\?windows-mpv-embedded-v2"\)/);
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
  assert.ok(desktop.includes("Number(b.seeds)||0)-(Number(a.seeds)||0)"));
  assert.doesNotMatch(desktop, /item\.provider|item\.seeds|item\.peers|peers\+["\x27] peers/);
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
  assert.ok(engine.includes("if (!source || !source.title) continue;"));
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


test("MPV exposes native audio and subtitle track selection for downloaded MKV files", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const main = await readFile(new URL("../desktop/main.cjs", import.meta.url), "utf8");
  const mpv = await readFile(new URL("../desktop/mpv-player-prototype.cjs", import.meta.url), "utf8");
  assert.match(desktop, /engine\.openNativePlayerDownload\(job\.id,fileIndex,getNativePlayerBounds\(\)\)/);
  assert.match(main, /case "audio-track": return nativePlayer\.selectAudioTrack\(value\)/);
  assert.match(main, /case "subtitle-track": return nativePlayer\.selectSubtitleTrack\(value\)/);
  assert.match(main, /case "tracks": return nativePlayer\.getTracks\(\)/);
  assert.match(mpv, /--osc=yes/);
  assert.doesNotMatch(desktop, /createTranscodePlayer|startCompatibilityPlayback/);
});

test("MPV owns the offline fullscreen controls and renders inside the Vivid surface", async () => {
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../styles/my-downloads.css", import.meta.url), "utf8");
  const mpv = await readFile(new URL("../desktop/mpv-player-prototype.cjs", import.meta.url), "utf8");
  assert.match(desktop, /engine\.openNativePlayerDownload/);
  assert.match(desktop, /scheduleNativePlayerLayout/);
  assert.match(css, /#offline-custom-controls[\s\S]*display:none!important/);
  assert.match(mpv, /--osc=yes/);
  assert.match(mpv, /--wid=/);
});

test("Windows player runtime and stylesheet have cache-busting URLs", async () => {
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const script = await readFile(new URL("../scripts/my-downloads.js", import.meta.url), "utf8");
  const worker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");
  assert.match(page, /my-downloads\.css\?v=windows-premium-offline-phase3-1/);
  assert.match(script, /desktop-offline\.js\?windows-mpv-embedded-v2/);
  assert.match(worker, /vivid-cinema-shell-v\d+/);
  assert.match(worker, /desktop-offline\.js\?windows-mpv-embedded-v2/);
  assert.match(worker, /my-downloads\.css\?v=windows-premium-offline-phase3-1/);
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
  assert.match(page, /my-downloads\.css\?v=windows-premium-offline-phase3-1/);
  assert.match(worker, /vivid-cinema-shell-v\d+/);
  assert.match(worker, /my-downloads\.css\?v=windows-premium-offline-phase3-1/);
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


test("Windows offline downloads use only the embedded MPV player", async () => {
  const bootstrap = await readFile(new URL("../scripts/my-downloads.js", import.meta.url), "utf8");
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const main = await readFile(new URL("../desktop/main.cjs", import.meta.url), "utf8");
  assert.match(bootstrap, /windows-mpv-embedded-v2/);
  assert.match(page, /id="offline-player-surface"/);
  assert.match(desktop, /engine\.openNativePlayerDownload\(job\.id,fileIndex,getNativePlayerBounds\(\)\)/);
  assert.match(desktop, /engine\.openNativePlayerLocal\(getNativePlayerBounds\(\)\)/);
  assert.doesNotMatch(desktop, /startCompatibilityPlayback|openDownloadTranscode|createTranscodePlayer/);
  assert.match(main, /createNativePlayerHost/);
  assert.match(main, /getNativeWindowHandle/);
  assert.doesNotMatch(main, /LocalTranscodeEngine|vivid-transcode-open/);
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

test("Phase 3 offline library separates active and saved shelves and renders progressively", async () => {
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const styles = await readFile(new URL("../styles/my-downloads.css", import.meta.url), "utf8");
  assert.match(page, /id="offline-library-load-more"/);
  assert.match(desktop, /let libraryVisibleCount=24/);
  assert.match(desktop, /const activeEntries=entries\.filter\(entry=>entry\.active\)/);
  assert.match(desktop, /savedEntries=entries\.filter\(entry=>!entry\.active\)/);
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



test("Phase 3 Windows offline library styling is scoped, responsive and accessible", async () => {
  const styles = await readFile(new URL("../styles/my-downloads.css", import.meta.url), "utf8");
  for (const selector of [
    "body.vivid-desktop-offline-library .offline-heading h1",
    "body.vivid-desktop-offline-library .offline-library-tools{",
    "body.vivid-desktop-offline-library .offline-media-card",
    ":focus-visible{",
    "@media(max-width:900px)",
    "@media(prefers-reduced-motion:reduce)",
    "body.vivid-desktop-offline-library :is(button,input,select,summary):focus-visible",
    "body.vivid-desktop-offline-library .offline-keyboard-hint"
  ]) assert.ok(styles.includes(selector), "missing Phase 3 style: " + selector);
});

test("Phase 3 native MPV surface retains accessible playback actions and settings", async () => {
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const controls = await readFile(new URL("../tests/desktop-playback-controls.test.mjs", import.meta.url), "utf8");
  for (const label of [
    'aria-label="MPV movie playback surface"',
    'aria-label="Back 10 seconds"',
    'aria-label="Forward 10 seconds"',
    'aria-label="Play or pause"',
    'aria-label="Chapter navigation"',
    "Audio, subtitles & playback settings"
  ]) assert.ok(page.includes(label), "missing accessible player element: " + label);
  assert.ok(controls.includes("MPV retains playback, seeking, volume, audio and subtitle controls"));
});

test("Phase 3 exposes the keyboard shortcuts already handled by the offline player", async () => {
  const page = await readFile(new URL("../my-downloads.html", import.meta.url), "utf8");
  const desktop = await readFile(new URL("../scripts/downloads/desktop-offline.js", import.meta.url), "utf8");
  const styles = await readFile(new URL("../styles/my-downloads.css", import.meta.url), "utf8");
  for (const label of ["class=\"offline-keyboard-hint\"", "Space</kbd>", "K</kbd>", "30 seconds", "F</kbd>", "Frame step"]) {
    assert.ok(page.includes(label), "missing keyboard shortcut help: " + label);
  }
  for (const shortcut of [
    'event.code==="Space"||key==="k"',
    'key==="arrowright"||key==="l"',
    'key==="arrowleft"||key==="j"',
    'key==="arrowup"',
    'key==="arrowdown"'
  ]) assert.ok(desktop.includes(shortcut), "missing player keyboard handler: " + shortcut);
  assert.ok(styles.includes(".offline-keyboard-hint{display:none}"));
  assert.ok(styles.includes("body.vivid-desktop-offline-library .offline-keyboard-hint{"));
  assert.ok(styles.includes("display:block;margin:12px 2px 0"));
});
