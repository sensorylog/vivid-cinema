# Vivid Cinema website CSS ownership map

**Branch:** `feat/website-ui-overhaul`  
**Purpose:** establish explicit ownership before the visual redesign starts.

## Runtime layers

| Layer | Source / runtime | Owns | Rules for future edits |
|---|---|---|---|
| Legacy foundation compatibility | `styles/vivid-foundation.css` | Existing base variables and shared foundational compatibility rules. | Keep legacy variables stable while consumers migrate. Do not assume it is interchangeable with the newer token set. |
| Legacy system primitives | `styles/vivid-system.css` | Existing reusable surfaces, cards, controls, focus treatments, and legacy semantic styling. | Treat as compatibility primitives until all page consumers are mapped. Avoid re-declaring generic `.vivid-card` behavior in page layers without a documented reason. |
| New design tokens | `tokens.css`, `typography.css`, `spacing.css`, `motion.css`, `theme.css` | New semantic color, type, spacing, motion, and theme variables. | New components should consume these tokens. Keep existing variables as aliases/compatibility until migration is complete. |
| Shared app shell | `vivid-shell.css`, `scripts/app-shell.js`, generated `vivid-app-shell.css` | Canonical header/navigation runtime, app-shell behavior, shared theme/media primitives, shared route transition and experience behavior. | Structural shell layout belongs here. `vivid-app-shell.css` is generated; edit its source files, then run `npm run build:app-shell-css`. |
| Sidebar layout variant | `vivid-sidebar-layout.css` (included in generated app-shell CSS) | Desktop sidebar, tablet rail/drawer, and compact phone navigation variant. | Keep scoped to `body.vivid-sidebar-layout` / `body.vivid-app-experience` variant selectors. Do not let it leak into the standard topbar layout. |
| Canonical media geometry | `vivid-media-layout.css` (also included in generated app-shell CSS) | Artwork frame sizing, image containment, media/player geometry contracts. | Frame owns layout; image/video content must not redefine surrounding page geometry. |
| Shared premium interaction layer | `vivid-premium-experience.css` (also included in generated app-shell CSS) | Route transition polish, tap/focus treatment, and shared mobile app-experience behavior. | Respect reduced motion, safe areas, and constrained-device fallbacks. |
| Page composition | Route-specific files such as `vivid-home.css`, `vivid-discovery.css`, `vivid-title.css`, `vivid-watch.css`, `vivid-landing.css` | Page-only layout and component composition. | Keep page selectors page-scoped where practical; do not put global header/card/token resets here. |
| Visual material / atmosphere | `vivid-atmosphere.css`, `vivid-liquid-glass.css` | Decorative materials, translucency, shadows, surface treatment, ambient visual effects. | Must not become the source of structural geometry or visibility state. Effects need reduced-motion/low-end fallbacks. |
| Responsive geometry | `vivid-viewport.css`, `vivid-desktop.css`, page-specific responsive rules | Viewport gutters, rail overflow, breakpoints, touch and desktop adaptation. | Prefer one authoritative geometry rule per component and breakpoint; avoid overriding component content/typography unless needed for layout. |
| Compatibility / final overrides | `vivid-audit-fixes.css`, `vivid-cleanup.css`, page polish files | Documented corrections for existing route regressions and final cascade fixes. | These are migration debt, not a permanent dumping ground. New rules should be moved to their owning layer after validation. |

## Current route stylesheet baseline

| Route | Stylesheet links in HTML | Notable page-specific layers |
|---|---:|---|
| `index.html` (landing) | 15 | landing composition, atmosphere, landing final pass, media layout, rounded cards, advertising |
| `home.html` | 18 | home shelves, home breathing effects, desktop adaptation, hero, mobile treatment, support, advertising |
| `discover.html` | 13 | discovery composition, standalone search, desktop adaptation, advertising |
| `title.html` | 17 | title composition, viewport geometry, title refresh/download presentation, advertising |
| `watch.html` | 17 | title base, archive cinema, watch player layout/polish, cleanup, advertising |

Counts include external icon CSS and route-specific layers. They are source reference counts, not measured network request counts, transfer bytes, render-blocking cost, or proof that every linked stylesheet is unused.

## Confirmed selector collision clusters

### Shell and navigation
- `.vivid-topbar`, `.vivid-nav`, `.vivid-navlinks`, and `.vivid-nav-search` appear in shell, cinematic, viewport, liquid-glass, and final audit layers.
- The shell layer owns structural geometry and visibility; material layers own appearance; viewport rules own responsive constraints; final audit rules should only carry verified compatibility corrections.
- Search open/hidden state and `data-vivid-ready` boot hiding are behavior contracts. Do not consolidate them into appearance-only selectors.

### Home rails and cards
- `.vivid-rail` and `.vivid-card` appear in cinematic, viewport, home composition, system primitives, liquid-glass, and audit-fix layers.
- `vivid-viewport.css` owns rail overflow and document-vs-rail scrolling behavior; `vivid-home.css` owns home-specific rail/card composition; `vivid-system.css` owns generic card primitives; material styles own hover/surface treatment.
- The home expanded-rail state and existing pseudo-element reset are functional behavior. Preserve them while moving declarations.

### Mobile navigation
- `.vivid-mobile-nav` has legacy, V2, atmosphere, premium-experience, and final audit rules.
- Active state, touch target size, safe-area offset, keyboard focus, hidden state, and reduced-motion behavior must be tested as one component contract.
- The sidebar layout is a separate opt-in variant and must not silently replace the standard navigation layout.

### Token overlap
- The newer semantic token files are additive, while `vivid-foundation.css` and `vivid-system.css` still support a broad legacy consumer set.
- Migrate one token family at a time and keep aliases until search confirms all consumers have moved.

## Build and test contract

- Edit app-shell source files, never hand-edit `styles/vivid-app-shell.css`.
- Run `npm run build:app-shell-css` after changing a source stylesheet.
- Run `npm run check:app-shell-css` to verify the generated bundle is current.
- `tests/app-shell-css-bundle.test.mjs` asserts byte-for-byte source/bundle parity.
- `npm run build:static` runs the generator before static output assembly.
- Preserve existing duplicate-link, PWA cache, reduced-motion, constrained-device, deferred-shelf, and playback tests.

## Safe migration order

1. Record browser screenshots and computed styles at phone, tablet, and desktop widths.
2. Migrate shell structure and responsive geometry without changing visual materials.
3. Migrate generic primitives and token consumers route by route.
4. Move page-specific composition into the page owner.
5. Reduce decorative/material overrides only after computed-style comparison.
6. Remove compatibility rules only after all target routes pass visual, interaction, accessibility, and PWA/offline checks.

## Explicit non-goals

- No stylesheet is removed solely because it is large or contains many `!important` declarations.
- No global one-bundle replacement is introduced without route-level unused-CSS and loading measurements.
- No service-worker cache or asset-version change is made without offline update regression coverage.
- No Android or Windows application source is modified by this website PR.

## Phase 2 shared experience ownership

- `styles/vivid-unified-experience.css` owns the cross-route visual language for body atmosphere, typography, common surfaces, controls, focus rings, and shared card/panel treatments. It is bundled into `styles/vivid-app-shell.css` for app-shell pages and injected by `automation/build-static-dist.mjs` for standalone published HTML pages.
- `styles/vivid-sidebar-layout.css` owns the responsive navigation drawer geometry and presentation. Tablet and desktop use an on-demand overlay; phones keep the bottom navigation.
- `scripts/app-shell.js` owns drawer creation, open/close state, keyboard dismissal, focus restoration, and route-selection dismissal. It does not own route definitions or feature behavior.


## Cross-page family styling

- `styles/vivid-unified-experience.css` now also owns common geometry and component treatment for discovery/catalogue, title/watch, personal spaces, editorial/news, live, anime, account/auth, parental controls, achievements, downloads/offline, donations, and legal/public-information pages.
- The static-site build applies the shared stylesheet and `vivid-app-experience` body class to every published HTML route that does not load the app shell. App-shell pages receive the same rules through `styles/vivid-app-shell.css`.
- Browser smoke tests serve `dist/` rather than source HTML so standalone-page styling is validated against the production assembly path.
