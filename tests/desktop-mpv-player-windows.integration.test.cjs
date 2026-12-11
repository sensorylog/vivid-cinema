"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createMpvPlayerPrototype } = require("../desktop/mpv-player-prototype.cjs");

test("staged Windows mpv decodes a video and responds to playback and track controls", {
  skip: process.platform !== "win32",
  timeout: 45000
}, async () => {
  const executablePath = path.resolve(__dirname, "../resources/native-player/mpv.exe");
  assert.ok(fs.existsSync(executablePath), "the pinned mpv runtime must be staged before this test");
  const mediaPath = path.resolve(__dirname, "../assets/videos/vivid-mascot.MP4");
  assert.ok(fs.existsSync(mediaPath), "the committed MP4 playback fixture must exist");
  assert.ok(fs.statSync(mediaPath).size > 0);

  let mpvStderr = "";
  const player = createMpvPlayerPrototype({
    socketTimeoutMs: 5000,
    connectTimeoutMs: 10000,
    spawn: (...args) => {
      const child = spawn(...args);
      child.stderr?.on("data", chunk => { mpvStderr += chunk.toString("utf8"); });
      return child;
    }
  });

  try {
    // Hosted Windows Actions runners are non-interactive services and cannot
    // reliably create a desktop HWND. Exercise real MPV decoding and IPC with
    // its null video/audio outputs here; embedded HWND arguments are covered
    // separately by the cross-platform MPV launch-contract tests.
    const started = await player.start(mediaPath, {
      executablePath,
      hardwareDecode: "auto-safe",
      headless: true
    });
    assert.equal(started.connected, true);

    // Readiness is established from live IPC properties rather than a
    // transient file-loaded event that may precede the pipe connection.
    let duration = { data: 0 };
    let tracks = [];
    const deadline = Date.now() + 15000;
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

    assert.ok(Number(duration.data) > 0, "mpv must expose decoded media duration after file-loaded. MPV stderr: " + mpvStderr);
    assert.ok(tracks.some(track => track.type === "video"), "video track should be enumerated");
    const audio = tracks.find(track => track.type === "audio");
    if (audio) await player.selectAudioTrack(audio.id);
    await player.selectSubtitleTrack(null);
    await player.setVolume(35);
    await player.seek(1);
    await player.play();
    await new Promise(resolve => setTimeout(resolve, 750));
    const pausedBefore = await player.getProperty("pause");
    assert.equal(pausedBefore.data, false, "MPV should remain in playback state after play()");
    await player.pause();
    const pausedAfter = await player.getProperty("pause");
    assert.equal(pausedAfter.data, true);
  } finally {
    await player.stop();
  }
});
