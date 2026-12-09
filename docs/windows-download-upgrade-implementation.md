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
## Phase 3 — Premium offline library and native player

Started on the same branch:
- Reworked the offline library into distinct **In progress** and **Saved to your device** shelves, retaining the existing movie/series grouping, episode controls, profile scoping, parental-control filtering, search, sort and playback actions.
- Added progressive rendering in batches of 24 library cards with a load-more control. Series season groups now start collapsed and episode rows are created only when a season is opened, avoiding thousands of hidden DOM rows for large season packs.
- Kept poster images lazy-loaded and decoding asynchronously; retained the existing content-visibility layout hints and legacy-PC low-effects path.
- Added regression coverage for the two library shelves and progressive rendering, and registered it in Windows CI.

Native player evaluation:
- The existing Chromium player remains the active playback path and FFmpeg/HLS remains the compatibility fallback. No native player binary or library is bundled yet.
- Initial technical comparison favours **libmpv** for the first embedding prototype: upstream recommends libmpv when mpv is used as another application's playback backend, and its API exposes playback commands/properties and rendering integration. Windows JSON IPC is also available over named pipes for a lower-risk isolated prototype. The IPC endpoint is explicitly local-only and must never be exposed to untrusted origins.
- libVLC remains the comparison candidate. Its embeddable C API and LGPL licensing are attractive, but the exact Windows plugin/runtime footprint, track/seek behaviour and Electron video-surface integration still need a reproducible prototype comparison.
- Added `desktop/mpv-player-prototype.cjs`: an isolated Windows-only mpv process/IPC spike. It requires an absolute verified `mpv.exe` and media path, uses a cryptographically random local named pipe (never TCP), disables user mpv configuration, supports hardware-decode auto-safe mode, and exposes play/pause/seek/volume/audio-track/subtitle-track/property commands. It is deliberately not wired into normal playback and does not replace the existing player.
- Added regression tests for argument construction, local-only IPC configuration, supported media types, platform/path guards and command validation; registered them in the normal test suite and Windows CI.
- Prototype boundary: this is an external-process IPC spike, not libmpv's embedded render API. It does not yet prove in-window video-surface embedding, track enumeration, resume persistence, hardware acceleration on real GPUs, or packaged runtime distribution. A real Windows mpv binary is not bundled.
- libVLC remains the second candidate; no comparable Windows runtime prototype has been built yet. The source-level comparison is not enough to declare a winner.

Phase 3 remaining:
- Build and run comparable Windows x64 libmpv and libVLC prototypes on the same media corpus; measure cold start, memory, CPU, package size, codec coverage, audio/subtitle selection, seeking and recovery.
- If libmpv wins, replace the external-process spike with the embedded libmpv render API and integrate it behind a feature-detected player adapter. Keep Chromium and FFmpeg/HLS as the fallback until the native path passes parity tests.
- Verify large-library rendering, active/completed state transitions, episode grouping, profile separation, parental controls and playback-position continuity in a packaged Windows build.
- Run packaged Windows tests on actual hardware; do not infer codec support or hardware decoding from metadata or CI alone.
- Complete binary redistribution, dependency notices, source/license compliance and installer-size review before bundling either engine.

## Planned remaining phases

- Phase 4: complete the whole-app Windows performance work and release verification.
- Phase 5: the additional targeted performance pass discussed in the project plan.

No user data is to be deleted or reset. Existing Player 1/Player 2 streaming, profile isolation, parental controls, Watch Room, installer/portable/update behavior, and existing downloads/playback positions must remain intact.
