import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [appShell, nativeCss] = await Promise.all([
  readFile(new URL("../scripts/app-shell.js", import.meta.url), "utf8"),
  readFile(new URL("../styles/vivid-native-app.css", import.meta.url), "utf8")
]);

test("Capacitor iOS is recognized independently of Safari standalone mode", () => {
  assert.match(appShell, /function isNativeIosRuntime\(\)/);
  assert.match(appShell, /document\.documentElement\.classList\.add\("vivid-ios-native"\)/);
  assert.match(appShell, /document\.documentElement\.classList\.add\("vivid-standalone"\)/);
});

test("iOS runtime detection uses Capacitor platform rather than user-agent guessing", () => {
  const helper = appShell.match(/function isNativeIosRuntime\(\)\s*\{([\s\S]*?)\n\}/)?.[1] || "";
  assert.match(helper, /window\.Capacitor\?\.isNativePlatform\?\.\(\)/);
  assert.match(helper, /window\.Capacitor\?\.getPlatform\?\.\(\)\s*===\s*["']ios["']/);
  assert.doesNotMatch(helper, /navigator\.userAgent|iphone|ipad|ipod/i);
});

test("iOS-specific native styling is scoped to the iOS runtime", () => {
  assert.match(nativeCss, /html\.vivid-ios-native/);
  assert.match(nativeCss, /env\(safe-area-inset-top/);
  assert.match(nativeCss, /env\(safe-area-inset-bottom/);
});
