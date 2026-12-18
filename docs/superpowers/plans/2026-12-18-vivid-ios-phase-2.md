# Vivid Cinema iPhone Experience Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Activate Vivid Cinema's existing native experience correctly in the Capacitor iOS runtime and establish regression coverage without changing browser, Android, or Windows behavior.

**Architecture:** Extend the existing shared JavaScript app shell to identify Capacitor iOS using the Capacitor platform API. Apply scoped iOS-native classes and safe-area refinements in the existing native stylesheet; keep the shared Vivid pages and navigation as the source of truth.

**Tech Stack:** JavaScript ES modules, Node.js built-in test runner, CSS, Capacitor 8.7.1 in the iOS CI workflow.

**Spec:** `docs/superpowers/specs/2026-12-18-vivid-ios-phase-2-design.md`

## Global Constraints
- Preserve the current Vivid Cinema interface, information architecture, brand identity, content hierarchy, and familiar workflows.
- Keep Android and Windows project files, scripts, and release paths unaffected unless a change is explicitly required and separately approved.
- Use safe-area-aware layout; do not use device-model detection or hard-coded notch offsets.
- Respect Reduce Motion, VoiceOver, Dynamic Type, keyboard presentation, and native touch behavior.
- Do not claim provider compatibility, AirPlay, Picture in Picture, background playback, or offline support until verified on real iPhones.
- Do not describe a simulator build as an iPhone-installable release.

## Review Focus
- Browser Safari on iOS: must not receive native-only runtime classes.
- iOS Safari installed PWA: must retain existing standalone behavior without being mistaken for Capacitor.
- Capacitor Android: must retain generic native styling and existing Android navigation.
- Capacitor iOS: must receive native and iOS-specific classes even though display-mode standalone is false.
- iPadOS desktop-class user agent: Capacitor getPlatform() must be authoritative; iOS runtime detection must not depend on an iPhone user-agent substring.

---

### Task 1: Capacitor iOS runtime activation

**Files:**
- Modify: `scripts/app-shell.js`
- Modify: `styles/vivid-native-app.css`
- Create: `tests/ios-experience.test.mjs`
- Modify: `.github/workflows/ios-build.yml`

**Interfaces:**
- Add `isNativeIosRuntime()` in `scripts/app-shell.js`; it returns true only when Capacitor reports a native platform and `getPlatform() === "ios"`.
- `setStandaloneExperience()` must preserve PWA behavior and additionally add `vivid-standalone` and `vivid-ios-native` for Capacitor iOS.
- iOS-only CSS must be scoped under `html.vivid-ios-native`; generic native CSS remains scoped under `html.vivid-native-app`.

- [ ] **Step 1: Write the failing regression tests**
  Add tests named:
  - `Capacitor iOS is recognized independently of Safari standalone mode`
  - `iOS runtime detection uses Capacitor platform rather than user-agent guessing`
  - `iOS-specific native styling is scoped to the iOS runtime`
  Assert the required helper, classes, platform API usage, and CSS scoping.

- [ ] **Step 2: Run the focused test and verify RED**
  Run: `node --test tests/ios-experience.test.mjs`
  Expected: FAIL because the iOS runtime helper/classes and scoped iOS rules do not exist yet.

- [ ] **Step 3: Implement runtime detection and scoped styling**
  Add the Capacitor iOS runtime helper, apply the classes during app-shell initialization, and add only iOS-scoped safe-area refinements. Do not install a custom iOS edge-swipe handler; UIKit owns that gesture.

- [ ] **Step 4: Run focused and repository verification**
  Run: `node --test tests/ios-experience.test.mjs`
  Expected: PASS.
  Run: `npm test`
  Expected: all repository tests pass.
  Run: `npm run build:static`
  Expected: static Vivid bundle is generated with native enhancements.

- [ ] **Step 5: Verify cloud simulator build**
  Run the Vivid Cinema iOS Build workflow on this branch.
  Expected: unsigned iOS Simulator app compiles and uploads successfully.

- [ ] **Step 6: Commit**
  Commit the implementation and regression tests on `feat/ios-foundation`; do not merge PR #687.
