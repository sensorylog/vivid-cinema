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

Initial implementation now on the same branch:
- Shared `DownloadEngineOrchestrator` with explicit engine ordering, adapter selection, task ownership, progress/state events, pause/resume/cancel/status routing, and controlled fallback only when an engine fails to start.
- WebTorrent adapter using the existing WebTorrent runtime.
- aria2 JSON-RPC adapter with resumable tasks, per-task directories, progress/status, pause/resume/cancel, and a private loopback RPC endpoint. It expects the signed-off Windows binary at `resources/download-engines/aria2/aria2c.exe`; packaging that binary and license notices remains part of engine integration/release verification.
- libtorrent worker adapter with a newline-delimited JSON stdio protocol, isolated child process, progress events, and pause/resume/cancel/status commands.
- Native C++ libtorrent worker source and vcpkg/CMake build definition. It has not yet been compiled or bundled for Windows.

Phase 2 remaining:
- Wire the orchestrator into the existing persisted Vivid job model and UI without breaking existing downloads or profile ownership.
- Build and package the aria2 and libtorrent Windows x64 binaries; include required notices and validate redistribution terms.
- Add engine-specific resume/recovery and partial-data verification. Do not assume resume state is interchangeable between engines.
- Add real Windows tests for all three engines, interrupted transfers, engine startup failure, fallback safety, selective files, and integrity checks.

## Planned remaining phases

- Phase 3: redesign My Downloads and offline playback; compare and integrate libmpv/libVLC as planned, with safe fallback and preservation of existing playback data.
- Phase 4: complete the whole-app Windows performance work and release verification.
- Phase 5: the additional targeted performance pass discussed in the project plan.

No user data is to be deleted or reset. Existing Player 1/Player 2 streaming, profile isolation, parental controls, Watch Room, installer/portable/update behavior, and existing downloads/playback positions must remain intact.
