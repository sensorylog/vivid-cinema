"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { createMpvPlayerPrototype } = require("../desktop/mpv-player-prototype.cjs");

async function createNativeHostWindow() {
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "$form = New-Object System.Windows.Forms.Form",
    "$form.Text = 'Vivid MPV integration host'",
    "$form.Width = 640; $form.Height = 360",
    "$form.Show()",
    "[Console]::Out.WriteLine($form.Handle.ToInt64())",
    "[Console]::Out.Flush()",
    "while ($form.Visible) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 50 }"
  ].join("; ");
  const host = spawn("powershell.exe", ["-NoProfile", "-STA", "-Command", script], {
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"]
  });
  const windowId = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("Timed out creating the native MPV host window.")), 10000);
    host.stdout.setEncoding("utf8");
    host.stdout.on("data", chunk => {
      output += chunk;
      const match = output.match(/(?:^|\\s)(\\d{5,})(?:\\s|$)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    host.once("error", error => { clearTimeout(timer); reject(error); });
    host.once("exit", code => { clearTimeout(timer); reject(new Error("Native host window exited: " + code)); });
  });
  return { windowId, close: () => { if (!host.killed) host.kill(); } };
}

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

  const host = await createNativeHostWindow();
  const player = createMpvPlayerPrototype({ socketTimeoutMs: 5000, connectTimeoutMs: 10000 });
  try {
    // Render into a real native host window, matching Vivid's embedded-window contract.
    const started = await player.start(mediaPath, { executablePath, hardwareDecode: "auto-safe", headless: false, windowId: host.windowId });
    assert.equal(started.connected, true);
    // mpv opens the media during process startup. Its file-loaded event can
    // precede the named-pipe connection, so readiness must be established
    // from the live IPC properties rather than relying on a transient event.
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
    assert.ok(Number(duration.data) > 0, "mpv must expose decoded media duration after file-loaded");
    assert.ok(tracks.some(track => track.type === "video"), "video track should be enumerated");
    const outputConfigured = await player.getProperty("vo-configured");
    assert.equal(outputConfigured.data, true, "MPV must configure a video output against the supplied native host window");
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
    await player.stop();
    host.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
