"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn: nodeSpawn } = require("node:child_process");
const net = require("node:net");
const { EventEmitter } = require("node:events");
const { LOCAL_VIDEO_EXTENSIONS } = require("./local-media.cjs");

function isSupportedFile(filePath) {
  return LOCAL_VIDEO_EXTENSIONS.includes(path.extname(String(filePath || "")).slice(1).toLowerCase());
}

function createMpvArguments({ ipcPath, hardwareDecode = "auto-safe", headless = true, startPaused = false, windowId = null, oscScriptPath = null }) {
  if (!ipcPath) throw new Error("An IPC endpoint is required.");
  if (!["auto-safe", "auto", "no"].includes(hardwareDecode)) throw new Error("Unsupported hardware decode mode.");
  if (windowId !== null && (!/^[0-9]+$/.test(String(windowId)) || BigInt(windowId) <= 0n || BigInt(windowId) > 0xffffffffn)) {
    throw new Error("A valid native host window handle is required for embedded playback.");
  }
  if (!headless && windowId === null) throw new Error("MPV must be attached to a Vivid host window.");
  if (!headless && (!oscScriptPath || !path.win32.isAbsolute(String(oscScriptPath)))) throw new Error("The packaged MPV on-screen controller script is required.");
  return [
    "--no-config", "--terminal=no", ...(headless ? ["--force-window=no"] : ["--force-window=yes", "--wid=" + String(windowId)]),
    "--idle=once", "--keep-open=no", "--keepaspect=yes", "--panscan=0", "--video-zoom=0", "--video-pan-x=0", "--video-pan-y=0",
    "--input-default-bindings=yes", "--input-cursor=yes", "--osc=yes", "--osd-level=1", "--osd-duration=2500",
    // Keep MPV frames available to Discord and other screen-sharing/capture apps.
    "--window-affinity=default",
    "--script-opts=osc-visibility=always,osc-hidetimeout=0,osc-deadzonesize=0", ...(headless ? [] : ["--script=" + String(oscScriptPath)]), "--cursor-autohide=0", "--save-position-on-quit=no",
    "--input-ipc-server=" + ipcPath, "--hwdec=" + hardwareDecode,
    // Local-file read-ahead and bounded decode queues reduce stalls on large 1080p/4K files.
    "--cache=yes", "--demuxer-max-bytes=128MiB", "--demuxer-max-back-bytes=32MiB", "--demuxer-readahead-secs=20",
    "--vd-lavc-threads=0", "--audio-buffer=0.4", "--video-sync=audio",
    ...(headless || startPaused ? ["--pause=yes"] : []), ...(headless ? ["--vo=null", "--ao=null"] : [])
  ];
}

function createMpvPlayerPrototype({
  platform = process.platform,
  spawn = nodeSpawn,
  connect = options => net.createConnection(options),
  fsModule = fs,
  randomBytes = crypto.randomBytes,
  socketTimeoutMs = 5000,
  connectTimeoutMs = 10000
} = {}) {
  let child = null;
  let socket = null;
  let pipePath = null;
  let exitDetail = null;
  let stderrTail = "";
  let nextRequestId = 1;
  let buffer = "";
  const pending = new Map();
  const events = new EventEmitter();

  function rejectPending(error) {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    pending.clear();
  }

  function attachSocket(candidate) {
    socket = candidate;
    socket.setEncoding("utf8");
    socket.on("data", chunk => {
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (!line.trim()) continue;
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.event) {
          events.emit("event", message);
          events.emit(message.event, message);
          continue;
        }
        if (!Number.isInteger(message.request_id)) continue;
        const entry = pending.get(message.request_id);
        if (!entry) continue;
        pending.delete(message.request_id);
        clearTimeout(entry.timer);
        if (message.error && message.error !== "success") entry.reject(new Error("mpv " + entry.command + ": " + message.error));
        else entry.resolve(message);
      }
    });
    socket.on("error", error => rejectPending(error));
    socket.on("close", () => {
      rejectPending(new Error("mpv IPC connection closed."));
      if (child && child.exitCode === null) {
        try { child.kill(); } catch {}
      }
      events.emit("exit", { reason: "ipc-closed" });
    });
  }

  function request(command, args = []) {
    if (!socket || socket.destroyed) return Promise.reject(new Error("The native player is not connected."));
    const requestId = nextRequestId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error("mpv command timed out."));
      }, socketTimeoutMs);
      pending.set(requestId, { resolve, reject, timer, command });
      socket.write(JSON.stringify({ command: [command, ...args], request_id: requestId }) + "\n", error => {
        if (!error) return;
        const entry = pending.get(requestId);
        if (!entry) return;
        pending.delete(requestId);
        clearTimeout(entry.timer);
        reject(error);
      });
    });
  }

  async function start(mediaPath, { executablePath, hardwareDecode = "auto-safe", headless = true, startPaused = false, startAt = 0, windowId = null, oscScriptPath = null } = {}) {
    if (platform !== "win32") throw new Error("The mpv Windows player is available only on Windows.");
    if (child) throw new Error("The native player is already running.");
    if (!executablePath || !path.isAbsolute(executablePath)) throw new Error("A verified absolute mpv.exe path is required.");
    if (!mediaPath || !path.isAbsolute(mediaPath) || !isSupportedFile(mediaPath)) throw new Error("Choose an absolute path to a supported video file.");
    if (!Number.isFinite(Number(startAt)) || Number(startAt) < 0) throw new Error("Start position must be a non-negative number.");
    const [binary, media] = await Promise.all([
      fsModule.promises.realpath(executablePath),
      fsModule.promises.realpath(mediaPath)
    ]);
    const [binaryStat, mediaStat] = await Promise.all([
      fsModule.promises.stat(binary),
      fsModule.promises.stat(media)
    ]);
    if (!binaryStat.isFile() || path.basename(binary).toLowerCase() !== "mpv.exe") throw new Error("The native player executable must be mpv.exe.");
    if (!mediaStat.isFile() || mediaStat.size <= 0) throw new Error("The selected media file is empty or unavailable.");

    const nonce = randomBytes(24).toString("hex");
    pipePath = "\\\\.\\pipe\\vivid-mpv-" + nonce;
    exitDetail = null;
    stderrTail = "";
    buffer = "";
    nextRequestId = 1;
    const args = createMpvArguments({ ipcPath: pipePath, hardwareDecode, headless, startPaused, windowId, oscScriptPath });
    child = spawn(binary, args, {
      cwd: path.dirname(binary),
      // MPV renders into Vivid's native child-window surface; it never creates a detached window.
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
      env: { ...process.env, MPV_HOME: path.dirname(binary) }
    });
    child.stderr?.on("data", chunk => {
      stderrTail = (stderrTail + String(chunk)).slice(-12000);
    });
    child.once("error", error => {
      exitDetail = { error: String(error?.message || error) };
      child = null;
      rejectPending(error);
      events.emit("error", error);
    });
    child.once("exit", (code, signal) => {
      exitDetail = { code, signal };
      rejectPending(new Error("The native player process exited."));
      if (socket && !socket.destroyed) socket.destroy();
      socket = null;
      child = null;
      pipePath = null;
      events.emit("exit", { code, signal });
    });

    try {
      await new Promise((resolve, reject) => {
        const deadline = Date.now() + connectTimeoutMs;
        let settled = false;
        const attempt = () => {
          if (settled) return;
          if (!child) {
            settled = true;
            const detail = exitDetail?.error || (exitDetail ? "exit code " + exitDetail.code + (exitDetail.signal ? ", signal " + exitDetail.signal : "") : "unknown process exit");
            const diagnostic = stderrTail.trim() ? "\nMPV output: " + stderrTail.trim().slice(-4000) : "";
            reject(new Error("MPV exited before its IPC endpoint was ready (" + detail + ")." + diagnostic));
            return;
          }
          const candidate = connect(pipePath);
          candidate.once("connect", () => {
            if (settled) { candidate.destroy(); return; }
            settled = true;
            attachSocket(candidate);
            resolve();
          });
          candidate.once("error", () => {
            candidate.destroy();
            if (settled) return;
            if (Date.now() >= deadline) { settled = true; reject(new Error("Timed out connecting to the local mpv named pipe.")); }
            else setTimeout(attempt, 30);
          });
        };
        attempt();
      });
    } catch (error) {
      const failedChild = child;
      child = null;
      pipePath = null;
      if (socket && !socket.destroyed) socket.destroy();
      socket = null;
      try { failedChild?.kill(); } catch {}
      rejectPending(error);
      throw error;
    }
    // Start MPV in idle mode, establish its private IPC channel first, then
    // ask it to open the media. A bad/unsupported file can no longer kill the
    // process before Vivid has connected and learned the real media error.
    try {
      await Promise.all([
        observeProperty("time-pos", 1),
        observeProperty("duration", 2),
        observeProperty("pause", 3),
        observeProperty("track-list", 4)
      ]);
      const loadfileArgs = Number(startAt) > 0
        ? [media, "replace", -1, { start: String(Number(startAt)) }]
        : [media, "replace"];
      await request("loadfile", loadfileArgs);
      return { connected: true, backend: "mpv-native-windows", hardwareDecode };
    } catch (error) {
      await stop();
      throw error;
    }
  }

  function observeProperty(name, id) {
    return request("observe_property", [id, name]);
  }

  async function stop() {
    if (!child) return false;
    const current = child;
    try { await request("quit"); } catch {}
    if (socket && !socket.destroyed) socket.destroy();
    socket = null;
    child = null;
    pipePath = null;
    if (current && current.exitCode === null) {
      try { current.kill(); } catch {}
    }
    rejectPending(new Error("Native player stopped."));
    return true;
  }

  return Object.freeze({
    start,
    stop,
    play: () => request("set_property", ["pause", false]),
    pause: () => request("set_property", ["pause", true]),
    frameStep: () => request("frame-step"),
    frameBackStep: () => request("frame-back-step"),
    seek: seconds => {
      const value = Number(seconds);
      if (!Number.isFinite(value) || value < 0) throw new Error("Seek position must be a non-negative number.");
      return request("seek", [value, "absolute+exact"]);
    },
    setVolume: volume => {
      const value = Number(volume);
      if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error("Volume must be between 0 and 100.");
      return request("set_property", ["volume", value]);
    },
    setSpeed: speed => {
      const value = Number(speed);
      if (!Number.isFinite(value) || value < 0.25 || value > 4) throw new Error("Playback speed must be between 0.25 and 4.");
      return request("set_property", ["speed", value]);
    },
    selectAudioTrack: id => {
      if (id !== null && (!Number.isInteger(Number(id)) || Number(id) < 1)) throw new Error("Audio track ID must be a positive integer or null.");
      return request("set_property", ["aid", id === null ? "no" : Number(id)]);
    },
    selectSubtitleTrack: id => {
      if (id !== null && (!Number.isInteger(Number(id)) || Number(id) < 1)) throw new Error("Subtitle track ID must be a positive integer or null.");
      return request("set_property", ["sid", id === null ? "no" : Number(id)]);
    },
    getProperty: name => request("get_property", [String(name)]),
    getTracks: async () => {
      const response = await request("get_property", ["track-list"]);
      return Array.isArray(response.data) ? response.data : [];
    },
    on: (event, listener) => events.on(event, listener),
    off: (event, listener) => events.off(event, listener),
    get connected() { return Boolean(child && socket && !socket.destroyed); }
  });
}

module.exports = { createMpvPlayerPrototype, createMpvArguments, isSupportedFile };
