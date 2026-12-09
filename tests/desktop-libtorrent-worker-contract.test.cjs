"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const worker = fs.readFileSync(
  require("node:path").join(__dirname, "../desktop/native/libtorrent/worker.cpp"),
  "utf8"
);
const manifest = JSON.parse(fs.readFileSync(
  require("node:path").join(__dirname, "../desktop/native/libtorrent/vcpkg.json"),
  "utf8"
));
const cmake = fs.readFileSync(
  require("node:path").join(__dirname, "../desktop/native/libtorrent/CMakeLists.txt"),
  "utf8"
);
const workflow = fs.readFileSync(
  require("node:path").join(__dirname, "../.github/workflows/windows-desktop.yml"),
  "utf8"
);

test("native libtorrent worker targets the pinned 2.1 public file-layout API", () => {
  assert.match(worker, /info->layout\(\)/);
  assert.doesNotMatch(worker, /info->files\(\)/);
  assert.match(worker, /storage\.file_path\(lt::file_index_t\{index\}\)/);
  assert.match(worker, /storage\.pad_file_at\(lt::file_index_t\{index\}\)/);
  const libtorrent = manifest.dependencies.find(item => item.name === "libtorrent");
  assert.ok(libtorrent, "the native worker must declare libtorrent");
  assert.equal(libtorrent["default-features"], false);
});

test("native worker converts UTF-8 paths with the C++17 iterator overload", () => {
  assert.match(worker, /u8path\(download_root\.begin\(\), download_root\.end\(\)\)/);
  assert.match(worker, /u8path\(relative_path\.begin\(\), relative_path\.end\(\)\)/);
  assert.match(worker, /const std::string relative_path = storage\.file_path/);
});

test("native worker retries metadata selection and validates selected file indexes", () => {
  assert.match(worker, /index >= 0 && index < storage\.num_files\(\)/);
  assert.match(worker, /found->second\.selection_applied = true/);
  assert.ok(worker.indexOf("found->second.selection_applied = true") > worker.indexOf("handle.file_priority("));
  assert.match(worker, /Task ID is already active/);
  assert.match(worker, /A non-empty task ID is required/);
});

test("Windows CI runs the libtorrent worker contract before the native build", () => {
  assert.match(workflow, /desktop-libtorrent-worker-contract\.test\.cjs/);
  assert.ok(
    workflow.indexOf("desktop-libtorrent-worker-contract.test.cjs") <
    workflow.indexOf("Build and stage Windows x64 download engines")
  );
  assert.match(workflow, /Native dependency cache hit:/);
});

test("native worker uses the same static MSVC runtime as its vcpkg dependencies", () => {
  assert.match(cmake, /cmake_policy\\(SET CMP0091 NEW\\)/);
  assert.match(cmake, /CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded\\$<\\$<CONFIG:Debug>:Debug>"/);
  assert.match(cmake, /x64-windows-static/);
});
