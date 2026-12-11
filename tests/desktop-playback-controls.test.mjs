import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const main = fs.readFileSync(path.join(root, "desktop", "main.cjs"), "utf8");
const preload = fs.readFileSync(path.join(root, "desktop", "preload.cjs"), "utf8");
const mpv = fs.readFileSync(path.join(root, "desktop", "mpv-player-prototype.cjs"), "utf8");
const bounds = fs.readFileSync(path.join(root, "desktop", "native-player-bounds.cjs"), "utf8");
const renderer = fs.readFileSync(path.join(root, "scripts", "downloads", "desktop-offline.js"), "utf8");
const page = fs.readFileSync(path.join(root, "my-downloads.html"), "utf8");
const styles = fs.readFileSync(path.join(root, "styles", "my-downloads.css"), "utf8");

test("offline movies render through MPV inside a Vivid-owned native window", () => {
  assert.match(page, /id="offline-player-surface"/);
  assert.match(page, /id="offline-player-title">MPV Player/);
  assert.doesNotMatch(page, /Vivid MPV Player|VIDEO WILL APPEAR HERE/);
  assert.match(main, /new BrowserWindow\(\{[\s\S]*parent: parentWindow/);
  assert.match(main, /getNativeWindowHandle\(\)/);
  assert.match(main, /readUInt32LE\(0\)/);
  assert.match(main, /nativePlayerHostWindow\.setBounds/);
  assert.match(main, /parentWindow\.getContentBounds\(\)/);
  assert.match(main, /await host\.loadURL\("about:blank"\)/);
  assert.match(bounds, /Number\(contentBounds\.x\) \+ relative\.x \* zoom/);
  assert.match(bounds, /Number\(contentBounds\.y\) \+ relative\.y \* zoom/);
  assert.match(mpv, /--wid=/);
  assert.match(mpv, /--osc=yes/);
  assert.match(mpv, /osc-visibility=always/);
  assert.match(mpv, /osc-hidetimeout=0/);
  assert.match(mpv, /--script=.*oscScriptPath/);
  assert.match(main, /scripts", "osc\.lua/);
});

test("downloaded movies and local files both use the one MPV playback backend", () => {
  assert.match(renderer, /engine\.openNativePlayerDownload\(job\.id,fileIndex,getNativePlayerBounds\(\)\)/);
  assert.match(renderer, /engine\.openNativePlayerLocal\(getNativePlayerBounds\(\)\)/);
  assert.match(preload, /openNativePlayerDownload/);
  assert.match(preload, /openNativePlayerLocal/);
  assert.doesNotMatch(renderer, /createTranscodePlayer|startCompatibilityPlayback|openDownloadTranscode/);
  assert.doesNotMatch(main, /LocalTranscodeEngine|vivid-transcode-open/);
});

test("MPV retains playback, seeking, volume, audio and subtitle controls", () => {
  for (const action of ['case "play"', 'case "pause"', 'case "seek"', 'case "volume"', 'case "speed"', 'case "audio-track"', 'case "subtitle-track"', 'case "tracks"']) {
    assert.ok(main.includes(action), "missing MPV command " + action);
  }
  assert.match(mpv, /setVolume/);
  assert.match(mpv, /setSpeed/);
  assert.match(mpv, /selectAudioTrack/);
  assert.match(mpv, /selectSubtitleTrack/);
  assert.match(mpv, /--osc=yes/);
});

test("the old Chromium offline player and its controls are not visible", () => {
  assert.match(page, /<video id="offline-player"[^>]*hidden/);
  assert.doesNotMatch(page, /offline-diagnostics|offline-media-summary|offline-file-details|offline-capability-grid|Playback diagnostics/);
  assert.doesNotMatch(renderer, /updatePlaybackDiagnostics|probePlaybackCapabilities|inspectMediaUrl/);
  assert.match(styles, /#offline-custom-controls,[\s\S]*display:none!important/);
  assert.match(styles, /native-mpv-active #offline-custom-controls\{display:grid!important\}/);
  assert.match(renderer, /configureNativePlayerControls\(true\)/);
  assert.match(renderer, /runNativePlayerCommand\("seek"/);
  assert.match(renderer, /runNativePlayerCommand\("volume"/);
  assert.match(styles, /\.offline-player-settings,[\s\S]*display:none!important/);
  assert.match(styles, /\.offline-player-section\{[\s\S]*width:min\(100%,1080px\)/);
  assert.match(styles, /\.offline-player-surface\{[\s\S]*width:min\(100%,960px\)/);
  assert.match(styles, /\.offline-player-section:fullscreen \.offline-player-surface/);
  assert.match(renderer, /scheduleNativePlayerLayout/);
  assert.match(renderer, /fullscreenchange[^\n]*scheduleNativePlayerLayout/);
});
