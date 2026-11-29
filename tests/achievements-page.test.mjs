import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("account is a navigable profile hub and links to the dedicated achievement page", () => {
  const html = read("account.html");
  assert.match(html, /class="account-dashboard"/);
  assert.match(html, /class="account-rail-links"/);
  assert.match(html, /id="household-section"/);
  assert.match(html, /id="household-profile-count"/);
  assert.match(html, /id="household-kids-count"/);
  assert.match(html, /id="household-protected-count"/);
  assert.match(html, /id="household-parent-controls"/);
  for (const section of ["profile-section", "preferences-section", "activity-section", "achievements-section", "security-section"]) {
    assert.match(html, new RegExp('href="#' + section + '"'));
  }
  assert.match(html, /href="achievements\.html"/);
  assert.doesNotMatch(html, /id="achievement-grid"/);
});

test("achievement destination has collection filters and an accessible detail dialog", () => {
  const html = read("achievements.html");
  assert.match(html, /id="achievement-gallery"/);
  assert.match(html, /data-achievement-filter="all"/);
  assert.match(html, /data-achievement-filter="earned"/);
  assert.match(html, /data-achievement-filter="locked"/);
  assert.match(html, /<dialog[^>]*id="achievement-detail-dialog"/);
  assert.match(html, /aria-labelledby="achievement-detail-title"/);
});

test("each catalog achievement has its own art treatment and gallery uses the live snapshot", () => {
  const css = read("styles/vivid-achievements-page.css");
  const ids = [...css.matchAll(/\.achievement-art\[data-achievement="([^"]+)"\]/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, 16);
  const js = read("scripts/achievements-page.js");
  assert.match(js, /getAchievementSnapshot/);
  assert.match(js, /vivid:achievements-changed/);
  assert.match(js, /showModal\(\)/);
});


test("household summary stays disabled while Kids Mode is paused", () => {
  const js = read("scripts/account.js");
  assert.match(js, /import \{ fetchProfiles \} from "\.\/profile-manager\.js"/);
  assert.match(js, /import \{ PROFILE_AVATARS \} from "\.\/profile-schema\.js"/);
  assert.match(js, /const KIDS_MODE_ENABLED = false/);
  assert.match(js, /claims\.profileId === "owner" && claims\.isKids !== true/);
  assert.match(js, /householdSection\.hidden = !KIDS_MODE_ENABLED \|\| !isMainProfile/);
  assert.match(js, /if \(KIDS_MODE_ENABLED && isMainProfile\) void loadHouseholdProfiles\(\)/);
  assert.match(js, /fetchProfiles\(\)/);
  assert.match(js, /household-profile-count/);
  assert.match(js, /household-kids-count/);
  assert.match(js, /household-protected-count/);
  const css = read("styles/vivid-account-cinematic.css");
  assert.match(css, /assets\/profile-avatars\.svg/);
  assert.match(css, /account-household-list/);
});
