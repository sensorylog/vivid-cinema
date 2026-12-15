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
