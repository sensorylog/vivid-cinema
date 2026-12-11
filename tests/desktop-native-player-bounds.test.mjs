import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { normalizeNativePlayerBounds, resolveNativePlayerScreenBounds } = require("../desktop/native-player-bounds.cjs");

test("embedded MPV surface bounds are converted from renderer-relative to desktop coordinates", () => {
  assert.deepEqual(
    resolveNativePlayerScreenBounds(
      { x: 180, y: 96, width: 1280, height: 800 },
      { x: 44.4, y: 210.6, width: 960.2, height: 540.4 }
    ),
    { x: 224, y: 307, width: 960, height: 540 }
  );
});

test("embedded MPV bounds scale with the active Electron page zoom", () => {
  assert.deepEqual(
    resolveNativePlayerScreenBounds(
      { x: 180, y: 96, width: 1280, height: 800 },
      { x: 44.4, y: 210.6, width: 960.2, height: 540.4 },
      1.25
    ),
    { x: 236, y: 359, width: 1200, height: 676 }
  );
});

test("native MPV surface bounds reject incomplete or unusably small rectangles", () => {
  assert.throws(() => normalizeNativePlayerBounds(null), /surface is not ready/);
  assert.throws(() => normalizeNativePlayerBounds({ x: 0, y: 0, width: 100, height: 80 }), /invalid dimensions/);
  assert.throws(() => resolveNativePlayerScreenBounds({ x: NaN, y: 0 }, { x: 0, y: 0, width: 400, height: 225 }), /content position is unavailable/);
});
