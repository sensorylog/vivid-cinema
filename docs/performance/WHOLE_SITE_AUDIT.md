# Vivid Cinema — whole-site performance audit

**Audit target:** `main` at `d53c02d066b4fbbe4458488ac4f7879f715fef86`  
**Audit branch:** `performance/full-site-audit-upgrade`  
**Scope:** static page entry points, shared app shell, route modules, stylesheets, service worker, cache headers, Home catalogue loading, Watch/player startup, and existing performance tests.

## Page inventory coverage

The root of the repository contains **56 HTML documents**. All 56 were inventoried for direct stylesheet links, script entry points, shared app-shell use, and atmosphere-module use. This includes consumer routes, Anime/Anime Premium, account/auth/profile routes, downloads/offline pages, editorial/community/admin surfaces, legal/help pages, 404, and the Google site-verification document.

The deeper code review prioritised shared runtime and high-cost paths used across many routes: `app-shell.js`, `atmosphere.js`, `pwa.js`, `service-worker.js`, Home's `script.js` and optional resources, `watch.js`, Watch Room playback, title download discovery, and global CSS. The route inventory is complete at the HTML-entrypoint level; the remaining work is CSS Coverage and route-specific runtime tracing for every feature family.

## Executive assessment

Vivid already has meaningful performance work: lazy poster images, visibility-triggered Home shelves, deferred Home enhancements, TMDB request de-duplication/session caching, stale-data fallback, a constrained-device visual profile, and delegated Home card events.

The gap is that these optimisations sit inside a growing multi-page application with substantial shared CSS and JavaScript, repeated global enhancements, and a service-worker strategy that can re-fetch unversioned code on every visit. The existing performance programme explicitly says real-device profiling is still outstanding. Source-level tests cannot establish smooth scrolling, real INP, LCP, network transfer, or video startup quality.

**This is a source/configuration audit, not a claim that live browser waterfalls or device traces have been captured.** The live Pages site was not inspectable through the available browser fetch in this audit. Actual compressed transfer sizes, TTFB, LCP element breakdowns, long tasks, memory, frame rate, and provider startup time remain to be measured in Chrome DevTools on the deployed site.

## Industry reference standard

Use the following as the engineering target, not a promise to reproduce private Netflix infrastructure:

- Core Web Vitals at the 75th percentile: LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1, measured separately for mobile and desktop.
- Make the LCP resource discoverable from HTML as early as possible; avoid hiding the primary content behind avoidable JavaScript/profile work or large render-blocking CSS.
- Split code by route and feature. Load optional features when requested or near the viewport, not merely because a user opened an unrelated page.
- Use a small critical CSS path, eliminate duplicate stylesheets, and avoid global effects/observers on pages that do not need them.
- Keep HTML revalidatable; serve content-hashed/versioned static assets with long-lived immutable caching. Do not force full downloads of unchanged CSS/JS on every navigation.
- Use measured image dimensions, responsive image variants, modern formats, correct loading priority, and lazy loading only for below-the-fold media.
- A first-party OTT video stack normally uses prepared multi-bitrate renditions, HLS or MPEG-DASH manifests, short media segments, client-side adaptive bitrate selection, and CDN/edge delivery near viewers.
- Netflix's Open Connect is a purpose-built, ISP-localized CDN with dedicated appliances and routing intelligence. Vivid cannot reproduce that infrastructure through front-end changes alone.

## Findings

### P1 — Shared stylesheets are injected globally after page parsing

`scripts/app-shell.js` calls both `ensureDesignSystemStyles()` and `ensureMediaLayoutStyles()` on every page using the app shell. These inject seven additional stylesheets: tokens, typography, spacing, motion, theme, media layout, and premium experience.

The HTML itself already references large route-specific stacks. Examples observed:

| Page | Stylesheet references in HTML |
|---|---:|
| Home | 18 |
| Title details | 18 |
| Discover | 14 |
| Collection | 15 |
| Watch | 14 |
| News | 13 |
| Search | 11 |
| Library | 13 |
| Landing | 15 |

For app-shell pages, the runtime-injected seven sheets are additional to those HTML references. Home also schedules Google Fonts and Bootstrap Icons CSS after first paint. These are stylesheet-link counts, **not measured transferred bytes**.

A static source-size estimate was calculated for representative routes by summing each unique local CSS file referenced in HTML plus the seven app-shell-injected CSS files. It excludes external CDN stylesheets, font files, and CSS injected by any other feature at runtime:

| Page | HTML stylesheet links | Estimated local CSS source |
|---|---:|---:|
| Home | 18 | ~426 KB |
| Title details | 18 | ~419 KB |
| Watch | 17 | ~416 KB |
| News | 14 | ~344 KB |
| Person | 13 | ~341 KB |
| Library | 13 | ~332 KB |
| Collection | 14 | ~322 KB |
| Discover | 13 | ~317 KB |
| For You | 12 | ~309 KB |
| Search | 11 | ~283 KB |
| Account | 10 | ~271 KB |
| Auth | 7 | ~249 KB |
| Anime | 9 | ~232 KB |
| Live | 7 | ~223 KB |
| Anime Premium | 5 | ~96 KB |
| African Stories | 5 | ~93 KB |

These are **uncompressed source-file totals**, not Network-panel transfer sizes. Brotli/gzip can reduce transfer bytes, but it does not eliminate CSS parsing, selector matching, style recalculation, or render-blocking stylesheet dependencies. The exact compressed bytes and unused-rule percentages still need a production Network capture and CSS Coverage run.

Large shared files include `vivid-liquid-glass.css` (~70 KB source), `vivid-audit-fixes.css` (~62 KB), `vivid-title.css` (~45 KB), `vivid-watch.css` (~45 KB), `vivid-home.css` (~41 KB), and `vivid-news.css` (~49 KB). Raw source size is not compressed transfer size, but the cascade and selector coverage need review.

**Action:** build a page-to-style dependency map, use CSS Coverage and rendering traces, move genuinely critical styles into a minimal first-paint path, and consolidate/defer only rules proven safe. Do not delete visual rules by filename or raw size.

### P1 — Duplicate stylesheet references

- `discover.html` includes `vivid-audit-fixes.css?v=top-safe-1` twice.
- `collection.html` includes the same stylesheet twice.
- `scripts/pwa.js` checks only for a `data-vivid-pwa-styles` marker. Pages that already include `vivid-pwa.css` directly do not carry that marker, so PWA initialization can append the same stylesheet again.

**Action:** deduplicate the two HTML references and make PWA style installation detect an existing stylesheet URL before inserting another one.

### P1 — Service-worker fetch mode bypasses the normal HTTP cache for unversioned code

In `service-worker.js`, unversioned JavaScript and CSS use `staleWhileRevalidate()`. Its refresh calls `fetchWithoutRedirect(request, { cache: "no-store" })`. That deliberately bypasses the browser HTTP cache; the service worker then writes the result to Cache Storage.

This means a cached stylesheet/script can be displayed immediately while a fresh network fetch is still started on each visit. The current `_headers` gives JS/CSS a one-day max-age, but the service-worker `no-store` request mode prevents that browser cache policy from doing its intended work for these refreshes. It can create avoidable repeat transfers and compete with active page/API requests.

Versioned assets already use a cache-first path. HTML has a separate no-cache/revalidation policy, which is appropriate for frequently updated page markup.

**Action:** establish a deliberate asset-versioning policy. Prefer content-hashed or reliably versioned static assets with long-lived immutable caching; for legacy unversioned files, use conditional revalidation rather than unconditional no-store downloads. Keep HTML freshness and auth/API cache exclusions intact. Add update and offline regression tests before changing the worker.

### P1 — Global atmosphere module adds work and delays navigation

Many pages import `scripts/atmosphere.js`. It can install:
- A document-wide MutationObserver for reveal effects.
- A second document-wide MutationObserver for ambient artwork on eligible pages.
- An ambient-art interval that rotates poster backgrounds.
- A global internal-link click handler for page transitions.

The transition handler prevents normal navigation, activates an overlay, and waits **150 ms** before assigning `location.href`. That delay is added to ordinary same-origin page navigation and is a plausible contributor to the reported feeling that taps/pages are sluggish.

**Action:** separate essential navigation from optional visual effects. Remove the manual click interception and use the existing CSS cross-document View Transitions API where supported. Scope observers and ambient effects to pages that actually use them, and keep reduced-motion and constrained-device behaviour.

### P1 — Watch Room runtime is eagerly loaded on ordinary Watch visits

`watch.html` loads `scripts/watch-room-playback.js` as a module on every Watch page. That module statically imports Firebase, Firebase Auth, Firestore, Watch Room API, provider adapters, and synchronization policy, then creates the Watch Room panel.

Most visits are ordinary movie/TV playback and do not enter a Watch Room. This is a strong route/feature-splitting opportunity, but its event ordering and room-mode behaviour must be preserved.

**Action:** load the Watch Room runtime only when room functionality is opened/needed, or defer it until after the primary Watch experience is ready. Room-mode URLs must still initialize immediately. Add tests for both normal playback and room sessions.

### P1 — Home entry module has a broad static dependency graph

`script.js` is about 47 KB source and statically imports catalogue, recommendations, library, intelligence, search, release alerts, reminders, push notifications, and related modules. Several of those features are not required to show the first Home viewport.

Good work already exists: poster images use lazy/async loading, secondary shelves are observed with a 700 px root margin, recommendations are idle-scheduled, and Home cards use delegated handlers. Preserve these protections.

**Action:** split optional Home features at their user-action or visibility boundary. Keep the first viewport, search trigger, core catalogue shelves, and essential account/profile rules responsive. Avoid starting push, reminder, recommendation, and intelligence work earlier than needed.

### P1 — Watch page startup and player ownership need a separate trace

`scripts/watch.js` is about 96 KB source and coordinates metadata, parental policy, playback selection, progress, Watch Rooms, secondary-player mounting, recommendations, and UI. The player source is set only after title metadata and playback-policy checks. Those checks protect playback and must not be bypassed.

The Watch HTML also loads Watch Room playback separately. The main Player 1 source is a third-party BingeAPI iframe, with EmbedWave as the regular movie/TV alternate. Vivid controls its own shell and when it assigns the iframe URL, but the third-party provider controls its internal player, stream manifests, buffering, bitrate switching, and media CDN.

**Action:** profile the Watch timeline from navigation → shell → metadata/policy → player selection → iframe navigation → first frame. Split noncritical recommendations/room UI from the primary player path without weakening parental checks, resume, or fallback. Do not claim Vivid controls the provider's video bitrate or CDN.

### P2 — Title page statically imports download discovery support

`scripts/title.js` statically imports the browser WebTorrent provider wrapper and download discovery helpers even when a visitor only wants to read title details. The WebTorrent library itself is fetched later by the provider, so this is not equivalent to downloading the full torrent client on every title visit; nevertheless, the feature wrapper and its dependencies can be moved behind the download action.

**Action:** defer download-only modules until a user opens the download workflow. Preserve title metadata, trailer, library actions, and all existing download flows.

### P2 — Static build currently copies source files without a front-end bundle step

`automation/build-static-dist.mjs` copies the site tree into `dist/` and generates SEO assets. It does not currently produce page-specific bundled/minified CSS/JS or content-hashed asset names. The browser therefore consumes the current collection of individual stylesheets and ES modules.

**Action:** evaluate a multi-page build/bundling step only after the dependency graph and public URL/service-worker constraints are mapped. Keep root public URLs, Cloudflare Pages deployment, Electron/Capacitor compatibility, dynamic imports, and source maps intact. This is a larger architectural change, not a blind one-shot bundling exercise.

### P2 — Third-party dependencies are spread across route entry points

Bootstrap Icons is linked from jsDelivr on many pages; Home defers it, while several other routes include it as a render-blocking stylesheet. Google Fonts and other external scripts are also present on selected pages. Every third-party origin adds DNS/TLS/request scheduling and a dependency outside Vivid's control.

**Action:** identify the actual critical third-party resources per route, self-host/subset stable fonts/icons where beneficial, and defer analytics/advertising/optional embeds. Preserve required ad placements, analytics, authentication, payment, and provider functionality.

### P2 — Home catalogue request volume should be measured, not guessed

`scripts/content.js` defines several Home shelves, including seven streaming-provider shelves. Each provider shelf may request both movie and TV results, and regional fallback can add another request wave. These shelves are already visibility-triggered, which is good.

**Action:** record the actual Network waterfall and request count as the user scrolls. Keep visible shelves prioritized, deduplicate shared requests, and avoid fetching a shelf until it is close enough to matter.

### P2 — Service-worker asset inventory needs maintenance

`APP_SHELL` in `service-worker.js` contains a long list of historical query-string variants and repeated entries. The optional precache function exists, but `scripts/pwa.js` intentionally does not bulk-precache this entire list on every visit; assets are otherwise cached on demand.

**Action:** reconcile the list with the current tree and remove stale entries only after checking offline routes, cache upgrades, and all app entry points. Do not re-enable bulk precaching as a shortcut.

### P2 — Automated performance tests are mostly source-contract tests

`tests/performance.test.mjs` verifies code structure and intended protections, but it cannot measure LCP, INP, paint/compositing cost, long tasks, scroll frame rate, or real transfer size. The performance programme records Phase 4 hardware profiling as outstanding.

**Action:** add a repeatable browser measurement run for representative routes and a real-device comparison. Establish numeric budgets only after reliable baselines exist.

## Video delivery: what Vivid can and cannot control

For an OTT service with first-party video rights and infrastructure, the normal target is a set of encoded renditions at multiple bitrates/resolutions, HLS or MPEG-DASH manifests, segmented HTTP delivery, client-side adaptive bitrate selection, and CDN distribution near viewers. Netflix's Open Connect is a dedicated global CDN with ISP-localized appliances and intelligent routing; it is not a front-end library that can be copied into Vivid.

Vivid's regular Player 1 currently delegates media playback to BingeAPI and EmbedWave embeds. Therefore:
- Vivid can optimize the Watch page, iframe timing, metadata requests, loading states, provider selection/fallback, and its own network traffic.
- Vivid cannot independently tune the provider's encoding ladder, manifest, segment size, CDN placement, bitrate algorithm, or provider buffering internals.
- A first-party HLS/DASH pipeline is a separate future capability for media Vivid is authorized to host, requiring storage, transcoding, delivery, rights, and operating-cost decisions. It must not replace current providers by assumption.

## Protected behaviour and release gates

Do not regress or casually refactor:
- Anime and Anime Premium provider logic, subscriptions, catalogue, and playback.
- Player 2.
- Regular movie/TV Player 1: BingeAPI primary and EmbedWave alternate.
- Watch Room sync, resume/progress, TV season/episode navigation, and parental playback policy.
- Authentication, profiles, library sync, recommendations, downloads, PWA/offline, advertising, payments, and public page URLs.
- Cloudflare Pages as the deployment target. No Netlify, Oracle, BKTU, or new hosting requirement.

Every implementation batch must include focused tests and the repository regression/syntax checks. Browser verification must cover cold and warm navigation, Home scroll, Discover, title details, Watch first frame, Watch Room, account state, and mobile/desktop layouts. Real browser measurements must be recorded separately from source tests.

## Prioritized implementation sequence

1. **Safe hygiene:** deduplicate stylesheet references and fix duplicate PWA style injection.
2. **Navigation and global runtime:** remove the fixed navigation wait and scope atmosphere/reveal observers.
3. **Network/cache:** redesign unversioned asset revalidation without weakening HTML freshness, auth/API exclusions, or offline support.
4. **Page workloads:** lazy-load Watch Room and title-download features; split Home optional modules.
5. **CSS/JS architecture:** page-specific critical CSS and a multi-page bundling/versioning strategy, with visual and URL regression coverage.
6. **Measurement gate:** collect DevTools traces and repeatable network/scroll/playback measurements on low-end and modern devices before claiming the upgrade complete.


## Changes already included in draft PR #617

The first implementation batch now:
- Reuses an existing `vivid-pwa.css` link instead of injecting a duplicate.
- Bundles the five design-system styles plus media-layout and premium-experience CSS into one versioned app-shell stylesheet, preserving cascade order and reducing seven shared stylesheet requests to one. This reduces request overhead; it does not by itself reduce the combined CSS source size or unused selector work.
- Starts Home's Firebase auth/profile restoration immediately instead of waiting for the app-shell idle callback, while retaining the profile gate and parental-policy enforcement.
- Removes the duplicate audit stylesheet references from Discover and Collection.
- Uses request `cache: "no-cache"` for stale-while-revalidate refreshes, preserving the cached-first response while allowing HTTP validation instead of forcing `no-store`.
- Reduces the fixed same-origin navigation wait from 150 ms to 60 ms and shortens the fade.
- Corrects the BingeAPI and EmbedWave Permissions-Policy origins.
- Defers Watch Room runtime loading on ordinary Watch visits until after title metadata and parental policy complete; a URL carrying a room session loads the room runtime immediately, before player-adapter readiness events. Anime routes skip this optional runtime.

- Removes the manual internal-link click interceptor and fixed navigation timer, leaving navigation native and retaining the existing CSS View Transitions API where supported.
- Stops the ambient-art MutationObserver from repeatedly collecting every page image after its collage is ready.
- Skips the reveal MutationObserver on Home and for reduced-motion users, and batches dynamic reveal scans to one animation frame.
- Adds regression tests for duplicate stylesheets, cache revalidation mode, native navigation, provider permission origins, and Watch Room lazy loading.

These changes are still awaiting the repository's CI and browser-smoke results. They have not been merged or deployed.

## Standards references

- [Google Search Central — Understanding Core Web Vitals](https://developers.google.com/search/docs/appearance/core-web-vitals)
- [web.dev — Rendering on the web](https://web.dev/articles/rendering-on-the-web)
- [MDN — HTTP caching](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Caching)
- [MDN — Cache-Control](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control)
- [Netflix Open Connect Appliances](https://openconnect.netflix.com/en/appliances)
- [Netflix Open Connect overview](https://openconnect.netflix.com/Open-Connect-Overview.pdf)


---

## 2026-12-10 follow-up — Vivid-wide audit in draft PR #627

**Target:** windows-upgrade/lean-runtime-and-download-integration  
**Status:** source/configuration review and low-risk fixes are in progress. No Windows package, release, merge or deployment has been performed for this follow-up.

### Areas cross-checked

- **Website and PWA:** retained the existing 56-page route inventory and prior hygiene work. Rechecked shared app-shell CSS consolidation, PWA stylesheet deduplication, native navigation, Home's deferred visual enhancements, Watch Room lazy loading, service-worker revalidation, and reduced-motion/legacy-device paths.
- **Windows/Electron:** reviewed BrowserWindow security settings, preload exposure, IPC sender checks, local static-server path containment, download ownership, title modal integration, native runtime packaging, HLS loading and direct-stream recovery.
- **Downloads and profiles:** title search reuses the existing desktop engine and exact release matcher. Account/profile transitions are serialized; stale search UI is closed and obsolete owner-switch requests cannot switch the engine back to an earlier profile.
- **Playback:** local HLS is used by the Windows direct-stream path; HLS buffer memory is bounded; Shaka retry parameters are bounded; online/offline listeners are cleaned up with the active stream. Embedded provider internals remain outside Vivid's control.
- **Firebase/Firestore:** reviewed user/profile ownership, server-managed collections, community writes, Watch Room/Club membership, public read-only projections, and the final default-deny rule. Sensitive membership, billing, provider, invitation and audit collections remain server-owned.
- **Cloudflare APIs:** reviewed the AI endpoint's Firebase token verification, body/prompt/token limits and no-store responses. Its in-memory per-isolate rate-limit map is best-effort, not a globally authoritative quota; a shared rate-limit binding is needed before relying on it as a hard abuse-control boundary.
- **Android integration:** reviewed generated native-project configuration and tests. Cleartext traffic is disabled; WebView cookie support is retained for Turnstile; the documented emulator smoke test does not replace physical-device testing.
- **Privacy/compliance:** the existing privacy notice states that DPC registration and verified data-controller contact details are outstanding. This is not a code-only fix and must be resolved with verified legal/owner information before making compliance claims or expanding personal-data processing.

### Low-risk corrections in this PR

- The Windows localhost server now reads the canonical CSP and Permissions Policy from the existing _headers file and applies the same security boundary to the bundled interface. Related cross-origin and content-sniffing headers are also set locally.
- The title-download modal now traps keyboard focus, restores focus on close, cancels stale episode requests, clears stale release selections, and closes when the active account/profile changes.
- Profile-owner switching is serialized and generation-checked so an older asynchronous profile bootstrap cannot finish late and switch downloads back to the previous owner.
- The Windows packaging workflow no longer packages the upgrade branch automatically. A manual package run requires an explicit boolean input; main retains its normal release workflow.
- Opt-in ?vividPerf=1 diagnostics now capture LCP, CLS session-window values, observed interaction-latency p98, long tasks, resource transfer and available JS heap information. It remains local-only and does not collect URLs, titles, account data or request payloads.

### Remaining evidence gates — intentionally not guessed

1. The updated Windows package inventory and installer/portable size have not been measured because the owner asked to defer Windows builds. The earlier 272 MiB installer/portable figures are the previous build, not results for this branch.
2. Startup, navigation, memory, CPU, scrolling, Core Web Vitals and first-frame timing still require browser/device traces. Source-contract tests do not prove real-device performance.
3. The AI endpoint's in-memory rate limit should be replaced with a shared Cloudflare rate-limit facility before it is treated as an enforceable cross-isolate quota.
4. The service-worker shell list still contains historical versioned entries. Do not remove them until offline routes and upgrade behavior are mapped and verified.
5. Android still requires physical-device checks for sign-in, Turnstile, fullscreen provider playback, microphone permission, rotation, low-memory pressure and interrupted downloads.
6. Privacy/controller identity and Ghana DPC status require owner/legal confirmation; no registration or controller identity has been invented here.

### Industry references used

- Electron security checklist: https://www.electronjs.org/docs/latest/tutorial/security
- Microsoft Windows app performance guidance: https://learn.microsoft.com/en-us/windows/apps/develop/performance/
- Apple HTTP Live Streaming: https://developer.apple.com/documentation/http-live-streaming
- Core Web Vitals thresholds and measurement: https://developers.google.com/search/docs/appearance/core-web-vitals

**Release boundary:** all of the above remains draft. Do not build or publish the x64 installer until the owner explicitly approves the packaged-app acceptance step.


### Additional Electron security/version findings

- External popups are now accepted only when their referrer is the trusted Vivid app origin; Firebase sign-in popups are limited to the exact Vivid Firebase handler and Google Accounts. Other external links must be HTTPS, have no embedded credentials, use the default HTTPS port, and must not target localhost, local/internal names or IP literals. Remote provider frames cannot directly launch arbitrary external windows.
- The current package pins Electron 45.2.1. Electron 45 is still within the currently supported three-major window, but Electron's current stable patch is 45.7.0 (released 2026-12-09). Upgrade the Electron patch and lockfile before release, then rerun the native-player, updater, WebView/Chromium and package tests. This patch bump is intentionally not applied without a lockfile install and native acceptance run.
- Electron's security checklist discourages enabling experimental Blink features. Vivid currently enables only AudioVideoTracks because the Windows offline player exposes embedded audio-track selection through the HTMLMediaElement API. This remains a documented exception until the equivalent MPV/native path is proven to preserve the existing built-in-player experience; removing it now would risk a user-visible regression.


- **Cloudflare preview-origin compatibility:** the App Check, profile, PIN, Watch Room and premium API routes intentionally accept HTTPS subdomains ending in the exact project suffix .vivid-cinema.pages.dev, because Cloudflare Pages preview deployments are part of the tested workflow. The audit checked that this is a parsed-hostname suffix check (not a string-prefix check and not a wildcard for all pages.dev projects); it was retained to avoid breaking trusted preview builds. Custom origins remain explicit environment configuration.
