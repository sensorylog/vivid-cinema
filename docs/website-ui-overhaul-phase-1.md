# Vivid Cinema website UI overhaul — Phase 1 CSS architecture baseline

**Audit date:** 2026-12-15  
**Repository:** `sensorylog/vivid-cinema`  
**Working branch:** `feat/website-ui-overhaul`  
**Base commit:** `008033cc9edededfc6ba31c76747fc49b2326183`  
**Scope:** website HTML/CSS presentation layer only. Android and Windows application source is out of scope.

## Purpose

Establish a current, evidence-based baseline before visual redesign and CSS consolidation. This is a source inspection, not a claim that browser screenshots, real-device performance traces, or production Core Web Vitals have been captured.

## Confirmed findings

### 1. Large page-specific CSS stacks

The homepage references 18 stylesheet files directly in HTML. The landing, discovery, title, and watch routes also load multiple layers of shared and page-specific CSS. The homepage's local stylesheet references include the foundation/system layers, the token files, landing/home composition, atmosphere, liquid-glass, media-layout, rounded-card, audit-fix, and advertising styles.

The current page stacks are not uniform. Do not force every route to load one global stylesheet bundle merely to make the HTML look simpler; that can increase unused CSS on pages that do not need those components.

### 2. Cascade complexity is concentrated in a few large files

Current source measurements from this branch:

| Stylesheet | Approx. source bytes | `!important` occurrences |
|---|---:|---:|
| `vivid-liquid-glass.css` | 71,165 | 729 |
| `vivid-audit-fixes.css` | 61,960 | 546 |
| `vivid-home.css` | 40,497 | 300 |
| `vivid-home-breathe.css` | 16,683 | 369 |
| `vivid-system.css` | 27,806 | 36 |
| `vivid-shell.css` | 24,051 | 36 |
| `vivid-cinematic.css` | 28,791 | 10 |

These counts indicate maintenance/cascade complexity; they do not prove that individual declarations are redundant or safe to remove. Responsive, accessibility, theme, and constrained-device overrides may be intentional.

### 3. Shared app-shell CSS is a hand-maintained combined layer

`styles/vivid-app-shell.css` currently contains concatenated sections for:
- semantic design tokens;
- typography, spacing, motion, and theme tokens;
- canonical media sizing;
- shared premium experience and navigation styles.

`scripts/app-shell.js` injects this combined file once during app-shell initialization. The individual token files and `vivid-media-layout.css` remain separately referenced by some HTML pages and by the service worker. Their separate loading can be important for early rendering and cache/update behavior; do not remove those references until render timing, stylesheet precedence, and offline update behavior are tested.

At the start of this phase, the combined stylesheet had no reproducible source generator. This PR now establishes that ownership: the sidebar/navigation section lives in `styles/vivid-sidebar-layout.css`, and `automation/build-app-shell-css.mjs` rebuilds the combined file from the eight maintained source stylesheets. `npm run build:static` now runs that generator before assembling the static site.

### 4. Existing guardrails already cover several duplication hazards

The current test suite includes checks that:
- root HTML pages do not include the same stylesheet URL more than once;
- Discover and Collection load `vivid-audit-fixes.css` only once;
- PWA style installation reuses an existing `vivid-pwa.css` link;
- canonical media layout remains loaded through the app shell and service worker;
- reduced-motion and constrained-hardware behavior remain present.

Keep these tests and extend them rather than duplicating their assertions.

### 5. Existing performance work must be preserved

Existing tests cover independently painted home shelves, deferred offscreen sections, lazy loading of search and optional modules, reduced-motion behavior, low-end Windows effects, watch-page blur reductions, and download-row updates without full-grid rerenders. These are compatibility requirements for the redesign.

### 6. Selector collision clusters are real, but not yet safe to flatten

A route-aware source pass confirms several high-overlap clusters:

| Component family | Stylesheets on affected routes | Why it needs deliberate migration |
|---|---|---|
| Header / navigation (.vivid-topbar, .vivid-nav, .vivid-navlinks) | vivid-shell.css, vivid-cinematic.css, vivid-liquid-glass.css, vivid-audit-fixes.css | The same shell geometry and controls are redefined by the structural shell, legacy cinematic styles, visual-material layer, and final audit overrides. Desktop search visibility and mobile navigation are explicit later compatibility fixes. |
| Home rails / cards (.vivid-rail, .vivid-card) | vivid-cinematic.css, vivid-viewport.css, vivid-home.css, vivid-audit-fixes.css, vivid-liquid-glass.css | Rail scrolling, card geometry, hover/focus, expanded catalogue state, and pseudo-element removal are handled in separate layers. These are behavior-sensitive, not simple duplicates. |
| Mobile navigation (.vivid-mobile-nav) | vivid-shell.css, vivid-cinematic.css, vivid-liquid-glass.css, vivid-audit-fixes.css | Legacy anchors, the V2 mixed anchor/button navigation, active states, reduced motion, and safe-area offsets coexist. A blind selector merge could break keyboard and touch behavior. |
| Design tokens | vivid-foundation.css, vivid-system.css, tokens.css, typography.css, spacing.css, theme.css | There are overlapping generations of semantic colors, typography, spacing, and layout tokens. The new token files are additive; existing legacy variable names are still referenced throughout page styles. |

The correct next step is to define a canonical owner for each component and migrate declarations in small, route-scoped steps. Do not delete legacy selectors until their remaining consumers and computed-style outcomes are verified.

### 7. The current homepage stack is 18 stylesheets, not 18 proof-of-waste requests

home.html currently links 18 stylesheets. The 18 includes functional page composition and shared presentation layers; it is not a measured transfer-size or render-blocking budget. index.html (the landing route) has a different 15-link stack. Discovery has 13 and watch has 17. This distinction matters: reducing request count by loading a single site-wide file could make every route download CSS it never uses.

### 8. Downloads-page policy is a known follow-up, not a stale test

The current `downloads.html` still exposes a direct Android APK link and says the current stable APK can be downloaded. The existing `tests/downloads-page.test.mjs` correctly asserts that current implementation. This conflicts with the agreed product policy for the website: keep the Android app listing visible, but disable website APK downloads; Windows app downloads remain available, and movie downloads remain available only inside the native apps. Do not call this test stale or weaken it. Implement the policy and update the test together in the planned Downloads-page redesign phase.

### 9. Latest CI verification

The latest full-suite CI run on the previous branch head reports 949/950 passing. The single failing assertion is the Downloads-page Android APK availability test described above. The new app-shell bundle parity test passes. The dedicated MPV embedded-player validation and Android debug APK build both passed. Browser navigation smoke testing was still in progress at the time of this audit update; do not report it as passed until its run concludes.
## Phase 1 implementation order

1. **Ownership map:** document which CSS layer owns tokens, shared primitives, app shell, page composition, visual effects, and temporary compatibility fixes.
2. **Conflict inventory:** compare repeated selectors and declarations only on pages that load the relevant stylesheets; record intentional state/media-query overrides separately.
3. **Safe deduplication:** remove only exact duplicate references or rules after confirming they do not provide early-render, cache, or cascade behavior. Keep page URLs and runtime contracts stable.
4. **Performance guardrails:** retain existing tests and add route-level CSS source-size/request budgets only after measuring a trustworthy baseline.
5. **Visual baseline:** capture the same representative pages at phone, tablet, and desktop widths before changing their appearance.
6. **Regression pass:** run targeted Node tests and browser tests where available; do not mark visual or live performance checks complete without actually running them.

## Priority routes for the CSS map

- Landing: `index.html`
- Home: `home.html`
- Discovery/search: `discover.html`, `search.html`
- Details: `title.html`, `person.html`
- Playback: `watch.html`
- Personal space: `library.html`, `collection.html`, `for-you.html`
- News and downloads: `news.html`, `downloads.html`
- Account/auth: `account.html`, `login.html`, `auth.html`

## Explicit non-goals for this phase

- No changes to streaming providers, player selection, anime behavior, account/authentication, Firestore rules, payments, downloads policy, or backend APIs.
- No changes to Android or Windows application files.
- No broad deletion or renaming of CSS files based on filenames, file size, or `!important` counts.
- No service-worker cache-version change without a corresponding cache-upgrade and offline regression test.

## Verification status

- [x] Repository tree and primary website entry points inspected.
- [x] Representative page stylesheet stacks inspected.
- [x] Route-scoped selector collision clusters and legacy token overlap documented.
- [x] Dedicated CSS ownership map and safe migration order documented.
- [x] Shared app-shell CSS loading and composition inspected.
- [x] Existing CSS/PWA duplication and performance tests inspected.
- [x] App-shell sidebar/navigation rules extracted into a maintained source stylesheet without changing the generated bundle.
- [x] Deterministic app-shell CSS build/check scripts added and wired into the static build.
- [x] Source composition verified byte-for-byte against the existing 29,947-character app-shell bundle.
- [x] Full automated test suite executed by PR CI: 949/950 passed; the remaining failure is the stale Android APK availability assertion documented above.
- [ ] Browser visual regression screenshots captured.
- [ ] Mobile/desktop real-device performance traces captured.
- [ ] CSS Coverage captured on representative routes.
