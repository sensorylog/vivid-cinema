# Vivid Cinema Website Unification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Deliver a consistent premium visual foundation across Vivid Cinema website pages and replace the permanent tablet/desktop sidebar with an accessible on-demand drawer.

**Architecture:** Keep the vanilla HTML/CSS/JS app shell. Add a shared design layer to the generated app-shell stylesheet, update the app-shell navigation builder to create an overlay drawer and external trigger, and preserve the phone navigation implementation. Add regression tests for shell behavior, CSS geometry, and cache coverage.

**Tech Stack:** HTML, CSS, browser JavaScript, Node.js built-in test runner, existing GitHub Actions.

**Spec:** docs/superpowers/specs/2026-12-15-premium-site-unification-design.md

## Global Constraints
- Continue on branch feat/website-ui-overhaul and PR #652.
- Do not change Android or Windows app source.
- Preserve all existing route targets and feature/business logic.
- Respect reduced motion, safe-area insets, and keyboard accessibility.
- Do not claim performance improvements without measured evidence.

## Review Focus
- Escape and outside-click closure must restore or preserve sensible focus behavior.
- Selecting a route must close the drawer without blocking navigation.
- Phone widths must not show the desktop trigger or lose the existing bottom navigation.
- Short desktop heights must allow the drawer links to scroll.
- Offline service-worker cache must include the new shared stylesheet and use a new cache version.

---

### Task 1: Add shared visual foundations

**Files:**
- Create: styles/vivid-unified-experience.css
- Modify: automation/build-app-shell-css.mjs
- Modify: tests/app-shell-css-bundle.test.mjs
- Modify: styles/vivid-app-shell.css (regenerated from sources)

- [ ] Add assertions that the generated bundle includes the shared experience source.
- [ ] Run the targeted test and confirm it fails before implementation.
- [ ] Add shared page, surface, type, form, button, card, and focus foundations using existing Vivid tokens.
- [ ] Regenerate the app-shell bundle and verify exact source parity.

### Task 2: Replace the permanent rail with an overlay drawer

**Files:**
- Modify: scripts/app-shell.js
- Modify: styles/vivid-sidebar-layout.css
- Modify: tests/premium-pwa-experience.test.mjs

- [ ] Add tests for a persistent external trigger, overlay backdrop, no permanent body gutter, and accessible open/close state.
- [ ] Run the targeted test and confirm it fails before implementation.
- [ ] Build the drawer trigger and backdrop in the shared shell; implement Escape, outside click, route selection, and focus restoration.
- [ ] Make the drawer hidden by default at tablet and desktop widths and visible only while expanded.
- [ ] Keep phone bottom navigation unchanged.

### Task 3: Update offline cache and versioning

**Files:**
- Modify: service-worker.js
- Modify: tests/premium-pwa-experience.test.mjs

- [ ] Assert the new shared stylesheet is precached and cache version advances.
- [ ] Run the targeted test and confirm it fails before implementation.
- [ ] Add the stylesheet to the shell cache and increment the shell cache version.

### Task 4: Verify and document

**Files:**
- Modify: docs/website-ui-overhaul-phase-1.md
- Modify: docs/website-css-ownership-map.md

- [ ] Run the full npm test and npm run check:syntax workflows in CI.
- [ ] Inspect the PR diff and confirm only website/shared-shell files changed.
- [ ] Record any remaining visual/browser verification gaps honestly.
