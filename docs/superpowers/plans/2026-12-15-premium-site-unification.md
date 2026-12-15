# Vivid Cinema Website Unification — Consolidated Delivery Plan

**Repository:** sensorylog/vivid-cinema  
**Branch:** feat/website-ui-overhaul  
**Pull request:** #652 (single draft PR)

## Delivery structure

This work is intentionally consolidated into three phases. Phase 1 is complete. Finish Phase 2 before starting Phase 3. Do not create another PR or split the remaining work into additional phases.

1. **Phase 1 — Foundation (complete):** CSS ownership, deterministic app-shell bundle generation, architecture baseline, and static-build foundations.
2. **Phase 2 — Premium redesign (in progress):** Complete the shared design language and consistent visual redesign across every published user-facing website route, including desktop/tablet drawer navigation and phone navigation preservation.
3. **Phase 3 — Finalization:** All remaining work in one phase: route-by-route visual refinement, responsive behavior, accessibility and interaction polish, measured performance work, PWA/offline checks, full regression testing, and release readiness.

## Non-negotiable constraints

- Continue only on PR #652 and its existing branch.
- Website scope only. Do not change Android or Windows application source.
- Preserve route destinations, streaming providers/players, anime behavior, authentication, profile/Kids Mode gating, backend APIs, and app business logic.
- Website movie downloads remain unavailable; the notice must direct users to either the Windows or Android app.
- The website Downloads page must provide working Windows installer/portable and Android APK download actions.
- Preserve reduced-motion behavior, safe-area insets, keyboard accessibility, and visible focus.
- Do not claim performance gains without fresh measurements.
- Keep the PR draft until all three phases are complete and verification is clean.

## Phase 2 — Premium redesign

- [x] Establish shared design tokens and page-family foundations.
- [x] Add the shared stylesheet to the generated app-shell bundle with deterministic parity checking.
- [x] Apply the shared foundation to standalone pages and generated SEO title pages in the production static build.
- [x] Replace the permanent tablet/desktop rail with an on-demand overlay drawer and persistent compact trigger.
- [x] Preserve phone bottom navigation and More destinations.
- [x] Add route-wide browser coverage and desktop/phone screenshot capture.
- [ ] Review actual screenshot artifacts and refine any inconsistent page families.
- [ ] Verify the complete set of user-facing routes and all navigation states in Chromium and WebKit.
- [ ] Confirm both app download buttons work, including direct Android APK resolution, and website movie-download messaging names both apps.
- [ ] Close any Phase 2 visual or responsive gaps identified by browser evidence.

**Phase 2 exit criteria:** all user-facing pages share a coherent premium design system; no page family looks like a disconnected legacy interface; desktop/tablet/phone navigation is consistent and usable; download policy matches the requirements above; browser screenshots have been reviewed.

## Phase 3 — Finalization

- [ ] Refine every route/page family based on the Phase 2 screenshot review.
- [ ] Verify responsive layouts at phone, tablet, desktop, and short-height viewports.
- [ ] Audit keyboard navigation, focus restoration, Escape/backdrop behavior, labels, contrast, reduced motion, and accessible states.
- [ ] Verify service-worker cache updates and offline loading for the shared design layer.
- [ ] Run production static build and inspect the generated output, including SEO-generated title routes.
- [ ] Run full unit tests, syntax checks, app-shell CSS parity, download tests, and Chromium/WebKit browser tests.
- [ ] Review all visual artifacts and fix regressions before final verification.
- [ ] Capture comparable browser performance traces and CSS coverage; optimize only evidence-backed bottlenecks and report measured results without overclaiming.
- [ ] Verify route integrity, console/network errors, and preservation of streaming, anime, authentication, profile gating, and download behavior.
- [ ] Update this plan, phase progress documentation, and PR body with actual results and any remaining limitations.

**Phase 3 exit criteria:** all required checks pass; all route families and responsive states are reviewed; no known release-blocking visual, accessibility, functional, offline, or performance regressions remain; the PR accurately documents evidence.

## Verification record

Record commit SHA, workflow links, pass/fail status, screenshot artifact review, and performance measurements here only after they exist. Queued or pending jobs are not passes. A previous commit's results do not validate a newer head.
