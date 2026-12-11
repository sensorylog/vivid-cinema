const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow } = require("electron");
const { createMpvPlayerPrototype } = require("../desktop/mpv-player-prototype.cjs");

const executablePath = path.resolve(__dirname, "../resources/native-player/mpv.exe");
const mediaPath = path.resolve(__dirname, "../assets/videos/vivid-mascot.MP4");
let parentWindow = null;
let hostWindow = null;
let player = null;

async function run() {
  assert.ok(fs.existsSync(executablePath), "staged mpv.exe must exist");
  assert.ok(fs.existsSync(path.join(path.dirname(executablePath), "vulkan-1.dll")), "staged Vulkan loader must exist");
  assert.ok(fs.existsSync(mediaPath), "committed MP4 fixture must exist");

  await app.whenReady();
  parentWindow = new BrowserWindow({
    width: 900, height: 640, show: true, backgroundColor: "#050608",
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  await parentWindow.loadURL("data:text/html;charset=utf-8,<html><body style='margin:0;background:#050608'></body></html>");
  const contentBounds = parentWindow.getContentBounds();
  const expectedBounds = { x: contentBounds.x + 80, y: contentBounds.y + 80, width: 720, height: 405 };
  hostWindow = new BrowserWindow({
    parent: parentWindow, ...expectedBounds,
    show: true, frame: false, resizable: false, backgroundColor: "#000000",
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  await hostWindow.loadURL("about:blank");
  assert.deepEqual(hostWindow.getBounds(), expectedBounds, "embedded host uses screen coordinates offset by the parent content origin");
  const hwnd = hostWindow.getNativeWindowHandle().readUInt32LE(0);
  assert.ok(hwnd > 0, "Electron must provide a valid Win32 HWND");

  player = createMpvPlayerPrototype({ socketTimeoutMs: 5000, connectTimeoutMs: 10000 });
  await player.start(mediaPath, {
    executablePath, hardwareDecode: "auto-safe", headless: false, windowId: String(hwnd), oscScriptPath: path.join(path.dirname(executablePath), "scripts", "osc.lua")
  });
  await player.play();
  await new Promise(resolve => setTimeout(resolve, 750));
  const output = await player.getProperty("vo-configured");
  assert.equal(output.data, true, "MPV must render into Electron's child BrowserWindow");
  const tracks = await player.getTracks();
  assert.ok(tracks.some(track => track.type === "video"), "embedded Electron host must expose a video track");
  process.stdout.write("MPV video output configured inside Electron child window.\n");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  try { await player?.stop(); } catch {}
  try { if (hostWindow && !hostWindow.isDestroyed()) hostWindow.close(); } catch {}
  try { if (parentWindow && !parentWindow.isDestroyed()) parentWindow.close(); } catch {}
  try { if (app.isReady()) app.quit(); } catch {}
});
