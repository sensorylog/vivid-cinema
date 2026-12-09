import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createMpvArguments, createMpvPlayerPrototype, isSupportedFile } = require("../desktop/mpv-player-prototype.cjs");

test("mpv prototype launches with isolated config, a local named pipe and hardware decode fallback", () => {
  const args = createMpvArguments({ ipcPath: "\\\\.\\pipe\\vivid-mpv-test", mediaPath: "C:\\Media\\film.mkv" });
  assert.ok(args.includes("--no-config"));
  assert.ok(args.includes("--input-ipc-server=\\\\.\\pipe\\vivid-mpv-test"));
  assert.ok(args.includes("--hwdec=auto-safe"));\n  assert.ok(args.includes("--osc=yes"));\n  assert.ok(args.includes("--input-default-bindings=yes"));
  assert.equal(args.at(-1), "C:\\Media\\film.mkv");
  const resumed = createMpvArguments({ ipcPath: "\\\\.\\pipe\\vivid-mpv-test", mediaPath: "C:\\Media\\film.mkv", startAt: 12.5 });
  assert.ok(resumed.includes("--start=12.5"));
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
});

test("mpv prototype is Windows-only and validates command values", async () => {
  const player = createMpvPlayerPrototype({ platform: "linux" });
  await assert.rejects(player.start("/media/film.mkv", { executablePath: "/tools/mpv.exe" }), /only on Windows/);
  assert.throws(() => player.seek(-1), /non-negative/);
  assert.throws(() => player.setVolume(101), /between 0 and 100/);
});

test("mpv prototype sends bounded controls over its private named-pipe protocol", async () => {
  const { EventEmitter } = await import("node:events");
  const path = await import("node:path");
  const mediaPath = path.resolve("prototype-fixture.mkv");
  const executablePath = path.resolve("mpv.exe");
  let child;
  const commands = [];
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
    spawn: () => {
      child = new EventEmitter();
      child.exitCode = null;
      child.kill = () => { child.exitCode = 0; child.emit("exit", 0); };
      return child;
    },
    connect: fakeConnect
  });
  const result = await player.start(mediaPath, { executablePath });
  assert.equal(result.connected, true);
  await player.play();
  await player.pause();
  await player.seek(42);
  await player.setVolume(65);
  await player.selectAudioTrack(1);
  await player.selectSubtitleTrack(null);
  assert.deepEqual(commands.slice(0,4).map(command => command[0]), ["observe_property","observe_property","observe_property","observe_property"]);
  assert.deepEqual(commands.slice(4).map(command => command[0]), [
    "set_property", "set_property", "seek", "set_property", "set_property", "set_property"
  ]);
  assert.deepEqual(commands[6], ["seek", 42, "absolute+exact"]);
  assert.deepEqual(commands[8], ["set_property", "aid", 1]);
  assert.deepEqual(commands[9], ["set_property", "sid", "no"]);
  assert.equal(await player.stop(), true);
});
