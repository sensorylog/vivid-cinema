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
## Planned remaining phases

- Phase 3: redesign My Downloads and offline playback; compare and integrate libmpv/libVLC as planned, with safe fallback and preservation of existing playback data.
- Phase 4: complete the whole-app Windows performance work and release verification.
- Phase 5: the additional targeted performance pass discussed in the project plan.

No user data is to be deleted or reset. Existing Player 1/Player 2 streaming, profile isolation, parental controls, Watch Room, installer/portable/update behavior, and existing downloads/playback positions must remain intact.
