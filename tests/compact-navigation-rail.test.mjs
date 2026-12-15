import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [shell, styles, bundle] = await Promise.all([
  readFile(new URL("../scripts/app-shell.js", import.meta.url), "utf8"),
  readFile(new URL("../styles/vivid-sidebar-layout.css", import.meta.url), "utf8"),
  readFile(new URL("../styles/vivid-app-shell.css", import.meta.url), "utf8")
]);

test("desktop navigation is a permanent compact rail, not an overlay drawer", () => {
  const start = shell.indexOf("function syncDesktopNavigation() {");
  const end = shell.indexOf("\nfunction syncMoreNavigation", start);
  const implementation = shell.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(implementation, /vivid-sidebar-expanded/);
  assert.match(implementation, /aria-pressed/);
  assert.doesNotMatch(implementation, /vivid-navigation-backdrop|vivid-navigation-trigger|scrollTo\(|pageScrollLock|lockPageScroll|unlockPageScroll/);
  assert.match(styles, /padding-left:88px!important/);
  assert.match(styles, /width:76px!important/);
  assert.match(styles, /:hover/);
  assert.match(styles, /overflow-y:auto!important/);
  assert.match(styles, /@media\(max-width:640px\)/);
  assert.match(styles, /padding-left:0!important/);
});

test("generated app-shell CSS contains the permanent rail source", () => {
  assert.ok(bundle.endsWith(styles));
});
