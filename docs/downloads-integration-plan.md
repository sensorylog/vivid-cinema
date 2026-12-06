# Vivid Cinema download integration plan

**Status:** Title-page movie/TV selection, native Windows torrent integration, multi-indexer search, browser WebTorrent/WebRTC, HTTP web-seed support and an optional self-hosted hybrid bridge are implemented in the website download PR. The bridge requires a separately deployed HTTPS Docker host and two Cloudflare Pages secrets before it can serve TCP/UDP-only swarms. Android native work is separate and out of scope. Real public-swarm and browser-device validation remain pending.
**Last updated:** 6 December 2026
**Reference source:** [Flickv4](https://github.com/sheeshcake/Flickv4), GPL-3.0, by Wendale Franz Dy.

## Goal

Add movie and TV-episode downloads to Vivid Cinema itself. The existing `downloads.html` page remains the installer-download page; the in-app media library will be a separate feature.

## Existing Vivid architecture (verified on main)

- Static HTML/CSS/ES modules; `scripts/watch.js` owns the watch page.
- `scripts/playback/player-engine.js` supports authorized direct HLS, DASH and file playback. Its direct resolver is intentionally disabled until a resolver and exact HTTPS host allowlist are configured.
- `scripts/playback/direct-stream-validation.js` validates direct stream URLs against that allowlist.
- `capacitor.config.json` packages the web app for Android with Capacitor.
- `desktop/main.cjs` runs the Electron desktop shell and a local HTTP server.
- `service-worker.js` caches the app shell; it is not a media download engine or a proxy for third-party streams.
- Existing `downloads.html`, `scripts/downloads.js` and `styles/downloads.css` download Vivid's application installers, not movie files.

## Reusable Flickv4 concepts

Review and adapt concepts from these source files; do not copy React Native-only imports into Vivid's browser modules:

- `src/services/DownloadService.ts`: job model, queue lifecycle, direct-file and HLS download orchestration, progress and resume state.
- `src/hooks/useDownloads.tsx`: observable download state.
- `src/screens/DownloadsScreen.tsx`: grouping movies and episodes and displaying status.
- `src/utils/hlsVariants.ts`: HLS master-playlist and variant concepts.
- `src/components/DownloadQualitySheet.tsx`: quality selection UX.

The Expo/React Native downloader, AsyncStorage, Notifee and native filesystem APIs are not drop-in dependencies for Vivid.

## Implemented foundation (31 October 2026)

- Added `scripts/downloads/download-manager.js`, a platform-neutral queue/state manager.
- Added `tests/download-manager.test.mjs` for identity validation, duplicate prevention, TV episode identity, interrupted-job recovery, adapter failure/retry, cancellation and asset removal.
- Added the queue and IndexedDB persistence test files to the `npm test` script.
- Added `scripts/downloads/indexeddb-persistence.js`, an IndexedDB metadata store explicitly scoped to a guest or authenticated owner ID. Separate owners cannot read each other's job lists. It stores job metadata only, not media blobs or provider URLs.
- Added `scripts/downloads/browser-direct-adapter.js`, which accepts only resolver-supplied HTTPS URLs on an explicit host allowlist, rejects redirects and non-video responses, streams direct video files into OPFS, reports byte progress, enforces a configurable size limit and cleans partial output on failure. It exposes local-file access/removal methods for later player integration.
- Corrected cancellation ordering so the manager waits for the transfer adapter to settle before asking it to remove partial output.
- The manager receives persistence and download adapters by dependency injection. It does not resolve media URLs, fetch media, write files, or claim offline playback. Persisted job metadata intentionally excludes source URLs and provider credentials.
- Added `my-downloads.html`, `scripts/my-downloads.js` and `styles/my-downloads.css` as a distinct offline-library route; the installer page remains unchanged. The shared desktop/mobile navigation links to the new page and the service worker precaches its shell assets.
- The library hydrates account/guest-scoped IndexedDB metadata. The OPFS adapter, queue controls and local offline player are wired as foundations.
- Torrent indexers provide discovery metadata, not a guarantee that a torrent is seeded or reachable from every platform. Streaming iframe providers are not used as download sources. Browser WebTorrent cannot connect to TCP/UDP-only peers; the website's optional hybrid bridge is the fallback for those swarms when deployed. OPFS availability, file-system permissions, storage quota and browser lifecycle vary; background-download guarantees are not made.

## Current torrent discovery and transfer path (Phase 2)

The title page now owns the download flow: movie release search, TV season selection, individual episode search, and complete-season-pack search. Selecting a release starts the platform engine without navigating to a separate download manager.

- **Windows desktop:** reuses `desktop/download-engine.cjs`, `torrent-search-api` public-provider discovery and the existing Node WebTorrent engine. This engine can use ordinary TCP/UDP BitTorrent peers.
- **Browser/PWA:** `cloudflare/functions/api/downloads/search.js` aggregates independent metadata sources: Torrentio, YTS (movie fallback), EZTV (TV fallback), The Pirate Bay via Apibay, TorrentsCSV and Nyaa (anime). Provider failures are isolated with `Promise.allSettled`; a failed indexer does not cancel successful results. The endpoint validates title coordinates, limits input and result counts, deduplicates info hashes and returns source-health diagnostics.
- **Browser transfer:** `scripts/downloads/browser-webtorrent-provider.js` uses pinned WebTorrent 3.0.21. It automatically prefers the optional hybrid bridge when configured, adds valid HTTPS web seeds when supplied, and otherwise uses WebRTC peers via a curated WSS tracker set. Ordinary TCP/UDP-only peers require the separate hybrid bridge. Downloads stage in OPFS and are handed to the browser's default Downloads flow; there are no folder-picker prompts. Season packs are delivered as one ZIP file whether the bridge or browser transport is used.
- **Android native:** the isolated branch `fix/android-download-isolated-engine-v2` contains the libtorrent4j engine and a WebView message bridge. It is not merged into this feature branch; only the minimal native-app integration required for the final one-PR delivery should be ported after its acceptance checks.
- **Known limitations:** public indexer availability and metadata quality vary; search results do not guarantee that a swarm is alive. Browser downloads can only transfer from WebRTC peers and supported web seeds. Browser season-pack saving requires a folder picker; browsers without one must use individual episodes or the native app. No production public-swarm transfer or real-device save test has yet been completed.


## Automatic website transport selection (6 December 2026)

The title-page browser adapter now chooses transports without asking the viewer:

1. **Hybrid bridge first when configured and healthy.** The optional Node.js service runs WebTorrent outside the browser, where it can use DHT and ordinary TCP/UDP peers. Cloudflare Pages proxies inspect/download requests and keeps the bridge bearer token server-side. The bridge can stream one selected file or package a season selection as a ZIP.
2. **HTTP web seeds when supplied by valid torrent metadata.** The browser adapter reads explicit `ws` web-seed URLs and calls WebTorrent's `addWebSeed` API. Only HTTPS URLs with basic local-host/private-network rejection are accepted. Web seeds must support browser CORS.
3. **Browser WebTorrent/WebRTC fallback.** A curated WSS tracker set supports WebRTC peer discovery. Tracker health and the presence of reported BitTorrent seeds do not prove that a WebRTC peer is reachable.

The hybrid bridge service is in `services/download-bridge`. See its README for Docker deployment and Cloudflare secret configuration. It is intentionally not represented as active until the service is actually deployed. A Pages-only deployment will continue to use web seeds and WebRTC; there is no browser-side technique that converts TCP/UDP BitTorrent sockets into WebRTC peers without a bridge or cooperating WebRTC seeders.

The bridge is a separate host and incurs its own bandwidth/storage costs. It disables swarm uploads by default, bounds concurrent jobs, uses a server-only token, strips untrusted tracker URLs, and expires idle torrent sessions. A torrent with no reachable peers or web seed still cannot be downloaded.

## Proposed Vivid design

1. **Shared web contract** — a platform-neutral download manager owns jobs, validation, queue state, progress events, cancellation, retry and metadata. Persist metadata separately from media bytes.
2. **Source discovery** — normalize metadata from independent indexers, retain the info hash and tracker metadata, match movie/year or exact season/episode/season-pack identity, and isolate indexer failures. Do not infer download URLs from an iframe or scrape a third-party player.
3. **Platform adapters**
   - Browser/PWA: WebTorrent/WebRTC for browser-compatible peers, File System Access API or OPFS-backed storage, and explicit fallback messaging when the swarm or save API is unsupported.
   - Android: libtorrent4j native engine through a tightly scoped WebView message bridge, with Android-managed storage and background transfer lifecycle.
   - Electron: existing Node WebTorrent engine through the main-process IPC bridge, using ordinary TCP/UDP peers and a user-selected or app-managed media directory.
4. **Offline library** — a distinct in-app page showing movies and grouped TV episodes, artwork/metadata, quality, size, status, play, retry and delete actions.
5. **Offline playback** — route completed local files or locally rewritten HLS playlists through a dedicated local-media player path; never send a local URI to an external iframe.
6. **Lifecycle and safety** — persist queue metadata, recover interrupted jobs, handle expiring URLs and partial files, verify completed assets, enforce disk-space limits, and provide explicit delete controls.

## Required safeguards

- No CAPTCHA, DRM, paywall or access-control bypass.
- No scraping of embed players or third-party sites to discover unauthorized media downloads.
- A software license or a developer's permission to reuse code does not grant rights to download, store or redistribute movies and TV episodes. Each media source must separately authorize downloads and offline storage.
- Never put provider secrets or signing keys in client-side code.

## Implementation sequence

1. Complete this architecture and dependency audit.
2. Define the resolver and platform-adapter interfaces with tests and no live media provider.
3. Implement and test the job store/queue and browser-safe direct-file adapter.
4. Add Capacitor Android and Electron adapters independently.
5. Connect the browser adapter to an authorized movie/TV resolver and route completed OPFS files into offline playback.
6. Connect only an authorized source and test movie, TV episode, stop/restart, app reload, low storage, expired URL and deletion on real devices.

## Acceptance criteria

- A download job survives app restart on supported native platforms.
- Progress and failures are visible and actionable. Stop/restart is available; true byte-range resume remains unimplemented.
- A completed item plays without a network connection.
- Movies and TV episodes are correctly grouped and identified.
- The same web UI works without importing React Native packages.
- Tests cover queue transitions, persistence, URL validation, partial-file cleanup and offline playback routing.

## Browser HLS offline storage milestone (in progress)

- Added `scripts/downloads/browser-hls-adapter.js` as a separate OPFS-backed HLS VOD adapter. It selects a bounded master-playlist variant, downloads initialization maps and media segments, writes a local rewritten media playlist, and exposes a blob-URL playlist for a future offline HLS player.
- The adapter requires an injected resolver to return both `type: "hls"` and `offlineAllowed: true`; all playlist, variant, map and segment URLs must pass the exact HTTPS host allowlist. It omits cookies, rejects redirects, enforces playlist/segment/total-size limits, supports bounded segment concurrency, and removes partial output after failure.
- Initial support is deliberately VOD-only: the media playlist must contain `EXT-X-ENDLIST`. Encrypted playlists, byte ranges, variable substitution, alternate audio/subtitle renditions, I-frame playlists and nested master playlists are rejected rather than silently producing incomplete offline files.
- The HLS adapter has dedicated parser, OPFS, authorization, host-validation and failure-cleanup tests in `tests/download-browser-hls-adapter.test.mjs`.
- The adapter is routed through the website download queue when the configured resolver returns an explicitly authorized HLS source. Offline playback uses Hls.js for MSE-capable browsers, with native HLS as a fallback; the service worker precaches the exact Hls.js build and serves it from cache while offline. The title-page still only offers options supplied by a configured provider, and no current provider has a verified HLS offline-entitlement contract. Real-device OPFS quota, reload, and offline playback validation remain required before treating this as production-ready. It does not support live streams, DRM, key extraction, or access-control bypass.
