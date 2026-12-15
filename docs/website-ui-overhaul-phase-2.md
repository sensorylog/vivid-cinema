# Website UI overhaul — Phase 2 progress

**Status:** In progress. This is an implementation checkpoint, not a phase-completion declaration.

## Implemented in the current branch
- Added a shared premium experience stylesheet for common typography, page backgrounds, surfaces, form controls, buttons, card boundaries, and focus states.
- Added the shared experience stylesheet to the generated app-shell bundle and its byte-for-byte parity test.
- Applied the same shared experience foundation to the public landing page.
- Updated the static-site build so every published HTML page without the app shell receives the shared stylesheet and experience class; app-shell pages receive the same rules through the generated bundle.
- Replaced the permanent tablet/desktop sidebar rail with an on-demand overlay drawer and a separate persistent menu trigger.
- Added backdrop dismissal, Escape dismissal, destination-selection dismissal, focus restoration, and keyboard focus containment.
- Extended the static build pass to apply the shared foundation to generated SEO title pages as well as source HTML routes.
- Preserved the existing phone bottom navigation and More destinations menu.
- Updated the app-shell stylesheet URL and service-worker cache version; precached the standalone shared stylesheet for the landing page.
- Added regression assertions for the drawer, shared landing-page styling, and offline cache.

## Design constraints retained
- Website-only changes. No Android or Windows app source changes.
- Existing routes, search, notifications, language control, authentication, Kids Mode, profile gating, streaming, and catalogue behavior remain out of scope for functional changes.
- No broad legacy stylesheet removal.
- No performance improvement claim without measured browser traces.

## Verification still required
- Run the targeted navigation and app-shell bundle tests.
- Run the full npm test suite and npm run check:syntax.
- Inspect desktop, tablet, and mobile screenshots for representative page families.
- Verify keyboard focus, Escape/backdrop closure, short-height scrolling, and route changes in a browser.
- Check PWA offline loading after the service-worker cache-version update.

No visual screenshot or browser interaction run has been collected for this checkpoint yet.

## Expanded page-family work

- Added shared component geometry across catalogue, library, editorial, live, account, profile, download, anime, parental-controls, achievements, offline, donation, and public-information surfaces.
- Standardized primary content cards to a 20px radius and raised utility panels to a 22px radius while preserving transparent legal reading surfaces and full-bleed playback compositions.
- Extended the shared typography, page-width, reading-width, section-heading, form-control, focus, empty-state, and raised-surface rules across secondary page families.
- Made the design tokens self-contained so standalone pages that do not load the full app-shell CSS stack still receive the same surface, border, type, spacing, and focus tokens.
- Refined the home rail/feature-card geometry and the title/watch hero, information panels, player frame, and recommendation-card treatments.
- Changed browser smoke tests to build and serve the production `dist/` output, then verify the shared design layer on all 52 user-facing HTML routes.
- Added browser coverage for desktop/tablet drawer behavior, mobile bottom navigation, shared card/panel geometry, and the downloads availability states.
- Added screenshot capture for 14 desktop page-family views and 8 phone views; the browser workflow uploads them with traces as a seven-day visual-review artifact.
- Updated the downloads page so both the Windows installer/portable build and the latest stable Android APK have working direct-download actions. Website movie-download messaging directs users to the Windows or Android app.
- Updated the title download gate to state clearly that website movie downloads are available in the Windows and Android apps. Native Android and Windows app adapters remain supported.

## Current verification state

- Source-to-app-shell CSS parity was regenerated after the expanded shared design layer.
- Latest automated workflow results are not yet available; GitHub Actions jobs are still queued on recent commits.
- The route-wide Playwright coverage is added but has not yet produced a Chromium/WebKit result.
- No screenshots, CSS Coverage report, or real-device performance traces have been collected. Phase 3 performance work and any performance claims remain blocked on fresh measurements.
