import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createMpvArguments, createMpvPlayerPrototype, isSupportedFile } = require("../desktop/mpv-player-prototype.cjs");

test("mpv prototype launches with isolated config, a local named pipe and hardware decode fallback", () => {
  const args = createMpvArguments({ ipcPath: "\\\\.\\pipe\\vivid-mpv-test", mediaPath: "C:\\Media\\film.mkv" });
  assert.ok(args.includes("--no-config"));
  assert.ok(args.includes("--input-ipc-server=\\\\.\\pipe\\vivid-mpv-test"));
  assert.ok(args.includes("--hwdec=auto-safe"));
  assert.equal(args.at(-1), "C:\\Media\\film.mkv");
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
