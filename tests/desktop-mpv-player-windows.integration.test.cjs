"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createMpvPlayerPrototype } = require("../desktop/mpv-player-prototype.cjs");

test("staged Windows mpv decodes a generated video and responds to native playback controls", {
  skip: process.platform !== "win32",
  timeout: 45000
}, async () => {
  const executablePath = path.resolve(__dirname, "../resources/native-player/mpv.exe");
  assert.ok(fs.existsSync(executablePath), "the pinned mpv runtime must be staged before this test");
  const ffmpegPath = require("../desktop/node_modules/ffmpeg-static");
  assert.ok(ffmpegPath && fs.existsSync(ffmpegPath), "the desktop FFmpeg test dependency must exist");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "vivid-mpv-integration-"));
  const mediaPath = path.join(directory, "native-player-smoke.mp4");
  const generated = spawnSync(ffmpegPath, [
    "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", "color=c=black:s=160x90:r=15:d=3",
    "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
    "-shortest", "-c:v", "mpeg4", "-c:a", "aac", "-t", "3", "-y", mediaPath
  ], { encoding: "utf8", timeout: 20000 });
  assert.equal(generated.status, 0, generated.stderr || generated.error?.message || "Could not generate native playback fixture.");
  assert.ok(fs.statSync(mediaPath).size > 0);

  const player = createMpvPlayerPrototype({ socketTimeoutMs: 5000, connectTimeoutMs: 10000 });
  let fileLoadedResolve;
  let fileLoadedReject;
  const fileLoaded = new Promise((resolve, reject) => {
    fileLoadedResolve = resolve;
    fileLoadedReject = reject;
  });
  const fileLoadedTimer = setTimeout(() => fileLoadedReject(new Error("mpv did not emit file-loaded for the generated video.")), 15000);
  // Subscribe before launching mpv: short fixtures can finish opening before
  // start() returns, and duration is legitimately unavailable until file-loaded.
  player.on("file-loaded", fileLoadedResolve);
  try {
    const started = await player.start(mediaPath, { executablePath, hardwareDecode: "no", headless: true });
    assert.equal(started.connected, true);
    await fileLoaded;
    let duration = { data: 0 };
    let tracks = [];
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      try { duration = await player.getProperty("duration"); }
      catch (error) {
        if (!/property unavailable/i.test(String(error?.message || error))) throw error;
      }
      try { tracks = await player.getTracks(); }
      catch (error) {
        if (!/property unavailable/i.test(String(error?.message || error))) throw error;
      }
      if (Number(duration.data) > 0 && tracks.some(track => track.type === "video")) break;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    assert.ok(Number(duration.data) > 0, "mpv must expose decoded media duration after file-loaded");
    assert.ok(tracks.some(track => track.type === "video"), "video track should be enumerated");
    const audio = tracks.find(track => track.type === "audio");
    assert.ok(audio, "audio track should be enumerated");
    await player.selectAudioTrack(audio.id);
    await player.selectSubtitleTrack(null);
    await player.setVolume(35);
    await player.seek(1);
    await player.play();
    await player.pause();
    const paused = await player.getProperty("pause");
    assert.equal(paused.data, true);
  } finally {
    clearTimeout(fileLoadedTimer);
    await player.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
