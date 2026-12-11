# Windows download upgrade implementation status

This work stays on `windows-upgrade/phase-1-download-intelligence` and is intended to ship as one reviewable PR after all five planned phases. It is Windows x64 only. No Netlify preview, website-wide unrelated changes, 32-bit build, merge, or production deployment is part of this work.

## Phase 1 — Download intelligence

Implemented in this branch:
- Revalidate the provider-owned release title in Electron's main process before accepting a download.
- Ignore renderer-supplied magnet URLs; resolve only the magnet associated with the server-side search result.
- Require exact movie title and release year, or exact series title and season/episode coordinates.
- Normalize common release-quality labels and filter by the selected label without claiming that filename tags prove actual media resolution.
- Deduplicate provider results by info hash where available; avoid merging different magnet URLs when no info hash is available.
- Exclude common sample/trailer/bonus video files and narrow season packs when an exact episode filename is identifiable.
- Add regression tests for similar titles, conflicting years, wrong episodes, anime release-group prefixes, quality labels, main-process validation, trusted magnets, and torrent file selection.

Validation status: tests are registered but have not yet been executed in a Windows runtime in this work session. Physical download-provider testing remains required before Phase 1 can be called fully verified.

## Phase 2 — Multi-engine download core

Implemented on the same branch:
- A shared `DownloadEngineOrchestrator` with engine ordering, task ownership, progress/state events, pause/resume/cancel/status routing, controlled startup fallback, and clean task shutdown.
- The existing WebTorrent 1.9.7 path remains the proven default and safe fallback. The Windows download job model now records the selected engine and preserves profile-scoped job storage.
- aria2 adapter: private loopback JSON-RPC with a random per-session secret, resumable per-job directories, progress/status, pause/resume/cancel, and dynamic selection of video payloads when torrent metadata is available. It expects `resources/download-engines/aria2/aria2c.exe`.
- libtorrent adapter: isolated worker process using a newline-delimited JSON protocol; progress/state, pause/resume/cancel/status; native worker source applies video/episode selection and rechecks existing partial files before resuming.
- Native engine integration in the existing Vivid download lifecycle: persisted engine identity, progress snapshots, pause/resume/cancel, completion file verification, and fallback to WebTorrent after a native runtime failure. Completed native tasks are removed from the engine without deleting their media files.
- Regression tests added for the three adapter contracts, orchestrator fallback/lifecycle, native job lifecycle, completion file filtering, and engine controls.
- Added a Windows-only real-transfer integration test that seeds one local torrent and verifies aria2 and libtorrent independently download byte-identical output. The Windows release workflow builds the helpers first, then runs this test; the test has not yet been executed.

Current routing is intentionally conservative: if no packaged native helper is present, Vivid continues using its existing WebTorrent engine. If a native helper is installed, the orchestrator tries libtorrent first and aria2 second; startup/runtime failures fall back to WebTorrent. The separate WebTorrent adapter contract is tested, while the existing mature WebTorrent integration remains the app's live third engine path.

Validation status: source and regression tests have been added and registered, but they have not been executed in a Windows runtime in this work session. No native binaries have been compiled or bundled yet, and real transfer/resume/integrity tests remain outstanding.

Phase 2 remaining:
- A Windows x64 build script and release-workflow step now stage aria2 1.37.0, compile the static libtorrent worker, and collect upstream license/source materials. This build step has not yet been executed; verify the binaries and all transitive notices before treating redistribution as signed off.
- Complete and test cross-engine partial-data verification, especially aria2 recovery when resuming data originally written by another engine.
- Run the adapter and Vivid integration tests, compile the C++ worker, and test each engine independently on Windows with interrupted transfers, provider failures, file selection, and corrupt/incomplete data.
- Run the new Windows x64 native-engine build/package step in the Windows release workflow and verify the resulting installer/portable artifacts include the helpers and license/source materials.
## Phase 3: premium offline library and native Windows player

- The Windows offline library separates active transfers from completed saved titles, progressively renders 24 entries at a time, and creates season episode rows only when a season is expanded. Search, filters, sorting, poster loading, per-profile ownership and existing download controls remain in place.
- The selected native backend is mpv. libmpv and libVLC were evaluated as integration options; mpv was selected for this Windows release because its supported Windows builds provide a ready native playback process, its JSON IPC API supports playback and track control over a private named pipe, and process isolation avoids adding a native Node/Electron ABI module to the app. This is an explicit V1 architecture choice, not a claim that mpv won a measured CPU or memory benchmark.
- The Vivid Native Player is MPV embedded as a native child window inside the offline library surface for completed downloads and local video files. Its on-screen controls and keyboard bindings provide playback, seeking, volume, audio and subtitle track selection through trusted main-process IPC. The player is sized to a normal 16:9 library surface and follows the library's borderless fullscreen layout; it does not request exclusive fullscreen.
- MPV explicitly uses the Windows default window-capture affinity so its video surface is not marked as excluded from screen capture. This supports Discord Go Live and other Windows capture tools; actual capture quality and shared audio remain dependent on Discord, Windows, GPU drivers, network bandwidth and the user's selected stream quality.
- The obsolete Chromium-player diagnostics panel, media inspection scan and device codec capability report have been removed from the offline library. The hidden HTML video element remains only as internal playback-state/seek-preview support; it is not a visible fallback player.
- desktop/mpv-player-prototype.cjs is now the production Windows player adapter: it validates absolute local media paths, uses a cryptographically random local named pipe (never TCP), disables external mpv configuration, uses safe automatic hardware decoding with mpv's software fallback, subscribes to playback and track properties, and cleans up child processes on exit or IPC failure.
- desktop/main.cjs owns player process creation and shutdown. Renderer access is limited to the trusted preload API. Download playback positions are restored and periodically persisted under the active profile; switching profiles stops playback before switching the download engine. The renderer checks parental-control permissions before opening a title.
- automation/build-windows-native-player.ps1 stages the pinned x64 baseline build from the upstream Windows build project, verifies its SHA-256 (0cccb9d22b802d041d32c5d607d8ba8096c7275c114ed3403340359099373166), checks the executable version, and stages mpv/FFmpeg source and license notices. The baseline x64 build is used rather than x86_64-v3 to avoid requiring newer CPU instruction sets. The Windows CI workflow runs a real headless mpv decode, track enumeration and playback-control smoke test before packaging. The runtime is packaged as an extra resource, not loaded from the ASAR archive.
- The visible offline playback surface uses MPV only. The previous visible Chromium offline player and its diagnostics interface are not offered as a second player. Existing Player 1/Player 2 online streaming servers are not replaced by this offline native backend.
- The mpv process is separate from the Electron renderer, so a native playback crash does not take down the Vivid app. The app stops the child process on profile switch, window destruction and application shutdown.

Phase 3 implementation passed the Windows native-player acceptance in workflow run 48342292030: the pinned runtime staged successfully, the generated video decoded, audio/video tracks were enumerated, and seek, volume, track selection, play and pause commands succeeded. The separate source bundle uploaded successfully. Physical-device checks for GPU-specific hardware decode, older integrated graphics, installer footprint, and extended playback stability remain Phase 4 release-validation work. The bundled runtime's complete transitive dependency/source notices must still be checked against the exact upstream archive before public redistribution.

## Phase 4: whole-app performance and release verification

- The Home ambient artwork carousel now stops its 4.2-second rotation when its artwork is outside the viewport, when the app tab is hidden, when reduced motion is requested, or when the low-end performance profile is active.
- Newsroom refresh now has a single-flight guard and a 30-second cooldown, preventing overlapping requests when its five-minute refresh timer and visibility-change event occur close together. Manual retry bypasses the cooldown.
- The Windows CI regression command now includes tests/performance.test.mjs, so these scheduling guarantees are checked with the desktop regression suite.
- Phase 4 remains measurement-led: compare cold/warm startup, FCP/LCP, interaction responsiveness, long tasks, renderer/main-process CPU and memory, background CPU while idle, GPU/software decode behaviour, and packaged installer footprint on the same machine and cache/network state.
- Run the existing playback matrix against physical Windows hardware, including older integrated graphics and software-decoding fallback. Keep account/profile restore, parental controls, both streaming players, Watch Room, PWA/offline, download recovery and native-player fallback in the release gate.
- Do not merge or publish until the full Windows package, update metadata, source/license bundle, and physical-device release checks are reviewed.

## Phase 5: additional targeted performance pass

- Apply a second focused optimization pass only where Phase 4 measurements identify a concrete bottleneck. Preserve the current lightweight architecture and all user-facing features.

