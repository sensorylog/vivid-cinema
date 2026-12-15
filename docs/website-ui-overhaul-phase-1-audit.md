# Vivid Cinema website UI overhaul — Phase 1 audit

**Scope:** website UI/CSS foundation only. Android and Windows work is explicitly out of scope for this PR.

**Baseline:** `main` at `008033cc9edededfc6ba31c76747fc49b2326183` (2026-12-14).

## Initial findings

This is a source-level inventory, not a browser performance measurement.

- The main home page references 18 stylesheets; other inspected high-traffic pages reference approximately 12–16.
- The landing page has its own token links. App routes also load the combined `vivid-app-shell.css` through `scripts/app-shell.js`.
- `vivid-app-shell.css` is a concatenated stylesheet containing the token foundations, media layout rules, and premium app-shell experience. It is not a runtime CSS import.
- The service worker precaches both the combined app-shell stylesheet and the individual token files. The landing page uses the individual token links, so those assets must not be removed merely because the combined app-shell bundle also contains their contents.
- The CSS cascade has substantial override pressure. The initial scan found hundreds of `!important` declarations in the largest visual layers and multiple selectors defined across foundational, page, and corrective stylesheets.
- The semantic token files (`tokens.css`, `typography.css`, `spacing.css`, `motion.css`, and `theme.css`) coexist with older custom-property systems. Their values and consumers need to be mapped before consolidation.

## Largest inspected stylesheet layers

Approximate source sizes from the repository inventory (not compressed transfer sizes):

| Stylesheet | Approx. size |
| --- | ---: |
| `vivid-liquid-glass.css` | 71 KB |
| `vivid-audit-fixes.css` | 62 KB |
| `vivid-home.css` | 41 KB |
| `vivid-atmosphere.css` | 35 KB |
| `vivid-cinematic.css` | 29 KB |
| `vivid-system.css` | 28 KB |
| `vivid-viewport.css` | 25 KB |
| `vivid-shell.css` | 24 KB |
| `vivid-home-breathe.css` | 17 KB |

## Phase 1 rules

1. Map stylesheet ownership and load order for each route before moving rules.
2. Trace token definitions and their consumers before merging or renaming variables.
3. Remove only exact duplicates when the remaining owner is loaded on every affected route; add a regression assertion for each such cleanup.
4. Do not bulk-delete `!important`, selectors, or legacy files based on file age or appearance.
5. Do not introduce cascade layers until the existing computed cascade has been validated; layer ordering can change the winner of existing selectors.
6. Preserve responsive navigation, theme switching, safe-area handling, reduced-motion behavior, offline shell caching, and player geometry.
7. Keep the PR website-only and retain existing functionality.

## First verified cleanup

The home stylesheet and shared viewport stylesheet both contained the same final reset for the `.vivid-rail::after` pseudo-element. The home page loads both layers, so the duplicate reset was removed from `vivid-home.css`; the shared rule remains in `vivid-viewport.css`. A regression test now asserts that the shared stylesheet owns this reset and that the duplicate does not return to the home layer.

## Validation status

- Repository branch and base commit verified.
- Diff verified against `main`.
- Regression assertion added.
- The full Node test suite has not yet been executed in this environment. Browser visual regression and real-device performance checks remain outstanding.
