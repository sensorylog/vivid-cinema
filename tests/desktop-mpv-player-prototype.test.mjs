import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createMpvArguments, createMpvPlayerPrototype, isSupportedFile } = require("../desktop/mpv-player-prototype.cjs");

test("mpv prototype launches with isolated config, a local named pipe and hardware decode fallback", () => {
  const args = createMpvArguments({ ipcPath: "\\\\.\\pipe\\vivid-mpv-test" });
  assert.ok(args.includes("--no-config"));
  assert.ok(args.includes("--idle=once"));
  assert.ok(args.includes("--keep-open=no"));
  assert.ok(args.includes("--keepaspect=yes"));
  assert.ok(args.includes("--panscan=0"));
  assert.ok(args.includes("--video-zoom=0"));
  assert.ok(args.includes("--video-pan-x=0"));
  assert.ok(args.includes("--video-pan-y=0"));
  assert.ok(args.includes("--input-ipc-server=\\\\.\\pipe\\vivid-mpv-test"));
  assert.ok(args.includes("--hwdec=auto-safe"));
  assert.ok(args.includes("--cache=yes"));
  assert.ok(args.includes("--demuxer-max-bytes=128MiB"));
  assert.ok(args.includes("--demuxer-max-back-bytes=32MiB"));
  assert.ok(args.includes("--demuxer-readahead-secs=20"));
  assert.ok(args.includes("--vd-lavc-threads=0"));
  assert.ok(args.includes("--audio-buffer=0.4"));
  assert.ok(args.includes("--video-sync=audio"));
  assert.ok(args.includes("--osc=yes"));
  assert.ok(args.includes("--window-affinity=default"));
  assert.ok(args.includes("--input-cursor=yes"));
  assert.ok(args.includes("--osd-level=1"));
  assert.ok(args.includes("--script-opts=osc-visibility=always,osc-hidetimeout=0,osc-deadzonesize=0"));
  assert.ok(args.includes("--cursor-autohide=0"));
  assert.ok(args.includes("--input-default-bindings=yes"));
  assert.equal(args.some(arg => arg.includes("film.mkv")), false, "media is loaded only after IPC connects");
  const visible = createMpvArguments({ ipcPath: "\\\\.\\pipe\\vivid-mpv-test", headless: false, windowId: "12345", oscScriptPath: "C:\\Vivid\\resources\\native-player\\scripts\\osc.lua" });
  assert.ok(visible.includes("--force-window=yes"));
  assert.ok(visible.includes("--wid=12345"));
  assert.ok(!visible.includes("--force-window=no"));
  const resumed = createMpvArguments({ ipcPath: "\\\\.\\pipe\\vivid-mpv-test" });
  assert.ok(resumed.includes("--idle=once"));
  assert.ok(!args.some(arg => arg.includes("tcp://") || arg.includes("0.0.0.0")));
});

test("mpv prototype accepts the existing supported local video formats only", () => {
  assert.equal(isSupportedFile("C:\\Media\\film.MKV"), true);
  assert.equal(isSupportedFile("C:\\Media\\captions.srt"), false);
});

test("mpv prototype rejects unsafe or incomplete launch options", async () => {
  const player = createMpvPlayerPrototype({ platform: "win32" });
  await assert.rejects(player.start("relative.mkv"), /absolute mpv.exe/);
  await assert.rejects(player.start("C:\\Media\\film.mkv", { executablePath: "relative\\mpv.exe" }), /absolute mpv.exe/);
  await assert.rejects(player.start(path.resolve("film.mkv"), { executablePath: path.resolve("mpv.exe"), startAt: -1 }), /non-negative/);
});

test("mpv prototype is Windows-only and validates command values", async () => {
  const player = createMpvPlayerPrototype({ platform: "linux" });
  await assert.rejects(player.start("/media/film.mkv", { executablePath: "/tools/mpv.exe" }), /only on Windows/);
  assert.throws(() => player.seek(-1), /non-negative/);
  assert.throws(() => player.setVolume(101), /between 0 and 100/);
  assert.throws(() => player.setSpeed(5), /between 0.25 and 4/);
});

test("mpv prototype sends bounded controls over its private named-pipe protocol", async () => {
  const { EventEmitter } = await import("node:events");
  const path = await import("node:path");
  const mediaPath = path.resolve("prototype-fixture.mkv");
  const executablePath = path.resolve("mpv.exe");
  let child;
  const commands = [];
  let spawnOptions;
  const fakeFs = {
    promises: {
      realpath: async value => value,
      stat: async () => ({ isFile: () => true })
    }
  };
  const fakeConnect = () => {
    const socket = new EventEmitter();
    socket.destroyed = false;
    socket.setEncoding = () => {};
    socket.write = (line, callback) => {
      const request = JSON.parse(line);
      commands.push(request.command);
      callback?.();
      queueMicrotask(() => socket.emit("data", JSON.stringify({ request_id: request.request_id, error: "success", data: true }) + "\n"));
    };
    socket.destroy = () => { socket.destroyed = true; socket.emit("close"); };
    queueMicrotask(() => socket.emit("connect"));
    return socket;
  };
  const player = createMpvPlayerPrototype({
    platform: "win32",
    fsModule: fakeFs,
    randomBytes: () => Buffer.from("0123456789abcdef0123456789abcdef0123"),
    spawn: (_binary, _args, options) => {
      spawnOptions = options;
      child = new EventEmitter();
      child.exitCode = null;
      child.kill = () => { child.exitCode = 0; child.emit("exit", 0); };
      return child;
    },
    connect: fakeConnect
  });
  const result = await player.start(mediaPath, { executablePath, startAt: 12.5 });
  assert.equal(result.connected, true);
  assert.equal(spawnOptions.windowsHide, true, "hide the console host while preserving the visible MPV video window");
  await player.play();
  await player.pause();
  await player.seek(42);
  await player.setVolume(65);
  await player.setSpeed(1.25);
  await player.selectAudioTrack(1);
  await player.selectSubtitleTrack(null);
  assert.deepEqual(commands.slice(0,4).map(command => command[0]), ["observe_property","observe_property","observe_property","observe_property"]);
  assert.deepEqual(commands[4], ["loadfile", mediaPath, "replace", -1, { start: "12.5" }], "mpv 0.38+ requires an insertion index before per-file options, and option values must be strings");
  assert.deepEqual(commands.slice(5).map(command => command[0]), [
    "set_property", "set_property", "seek", "set_property", "set_property", "set_property", "set_property"
  ]);
  assert.deepEqual(commands[7], ["seek", 42, "absolute+exact"]);
  assert.deepEqual(commands[9], ["set_property", "speed", 1.25]);
  assert.deepEqual(commands[10], ["set_property", "aid", 1]);
  assert.deepEqual(commands[11], ["set_property", "sid", "no"]);
  assert.equal(await player.stop(), true);
});


test("mpv startup failure includes the process exit code and captured stderr", async () => {
  const { EventEmitter } = await import("node:events");
  const path = await import("node:path");
  const mediaPath = path.resolve("prototype-fixture.mkv");
  const executablePath = path.resolve("mpv.exe");
  const fakeFs = {
    promises: {
      realpath: async value => value,
      stat: async () => ({ isFile: () => true, size: 10 })
    }
  };
  let child;
  const player = createMpvPlayerPrototype({
    platform: "win32",
    fsModule: fakeFs,
    randomBytes: () => Buffer.from("0123456789abcdef0123456789abcdef0123"),
    spawn: () => {
      child = new EventEmitter();
      child.exitCode = null;
      child.stderr = new EventEmitter();
      child.kill = () => {};
      queueMicrotask(() => {
        child.stderr.emit("data", Buffer.from("D3D11 device creation failed"));
        child.exitCode = 1;
        child.emit("exit", 1, null);
      });
      return child;
    },
    connect: () => {
      const socket = new EventEmitter();
      socket.destroyed = false;
      socket.destroy = () => { socket.destroyed = true; };
      queueMicrotask(() => socket.emit("error", new Error("pipe not ready")));
      return socket;
    },
    connectTimeoutMs: 1000
  });
  await assert.rejects(
    player.start(mediaPath, { executablePath }),
    /exit code 1[\s\S]*D3D11 device creation failed/
  );
});

test("mpv IPC errors identify the command that failed", async () => {
  const { EventEmitter } = await import("node:events");
  const mediaPath = path.resolve("prototype-fixture.mkv");
  const executablePath = path.resolve("mpv.exe");
  const fakeFs = { promises: { realpath: async value => value, stat: async () => ({ isFile: () => true, size: 10 }) } };
  const player = createMpvPlayerPrototype({
    platform: "win32", fsModule: fakeFs,
    spawn: () => { const child = new EventEmitter(); child.exitCode = null; child.kill = () => { child.exitCode = 0; child.emit("exit", 0); }; return child; },
    connect: () => {
      const socket = new EventEmitter(); socket.destroyed = false; socket.setEncoding = () => {};
      socket.write = (line, callback) => { const request = JSON.parse(line); callback?.(); queueMicrotask(() => socket.emit("data", JSON.stringify({ request_id: request.request_id, error: "invalid parameter" }) + "\n")); };
      socket.destroy = () => { socket.destroyed = true; socket.emit("close"); };
      queueMicrotask(() => socket.emit("connect"));
      return socket;
    }
  });
  await assert.rejects(player.start(mediaPath, { executablePath }), /mpv observe_property: invalid parameter/);
});


test("embedded MPV explicitly loads the packaged OSC controller", () => {
  const args = createMpvArguments({ ipcPath: "\\\\.\\pipe\\vivid-mpv-test", headless: false, windowId: "1234", oscScriptPath: "C:\\Vivid\\resources\\native-player\\scripts\\osc.lua" });
  assert.ok(args.includes("--script=C:\\Vivid\\resources\\native-player\\scripts\\osc.lua"));
  assert.throws(() => createMpvArguments({ ipcPath: "pipe", headless: false, windowId: "1234" }), /on-screen controller script is required/);
});
