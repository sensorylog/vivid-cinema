# Phase 4 — Android downloads and offline library

**Status:** Direct HTTPS downloads and the native libtorrent4j transfer path are now connected to the repository and Downloads library. The native path includes per-profile job persistence, magnet reattachment, metadata/file selection, video-only priorities, sequential file-piece ordering, periodic fast-resume checkpoints and a foreground-service owner. Phase 4 remains **open**: the new code still needs a clean CI run and seeded-transfer/device verification; the authorized release provider, SAF export for torrent files, HLS/DASH offline and full lifecycle acceptance are not complete.
**Audit:** [Android native download engine audit](android-native-download-audit.md)
**Branch:** `rebuild/android-native-v1`
**Delivery:** All five phases remain in one final PR.

## Product experience

The Downloads screen is intentionally Netflix-inspired, with a premium dark cinema presentation, artwork-style title tiles, and plain user language: Waiting to download, Downloading, Paused, Ready to watch offline, Try again and Play now. It shows a progress bar, percentage and transferred size. The offline player has a dedicated video-first screen with immersive fullscreen and persistent playback controls. It does not expose seed counts, peer counts, trackers, magnet links or other torrent-client diagnostics to ordinary users. Those details, if ever needed, remain internal diagnostics only.

## Android implementation now present

- Direct HTTPS transfer queue using WorkManager.
- SQLite job metadata and AES-GCM encrypted source credentials backed by Android Keystore.
- HTTPS allowlisting, redirect validation, HTTP Range resume and optional SHA-256 verification.
- Private app storage and user-selected Storage Access Framework destination.
- Premium Media3 offline movie player for completed files: seeking, elapsed/total time, 10-second rewind, 30-second forward, playback speed, audio/subtitle track selection where present, external SRT/VTT/ASS/SSA subtitle loading, immersive tap-to-exit fullscreen, clear playback errors, and playback-position persistence scoped to the active profile.
- Netflix-inspired Downloads library UI with clean status labels, progress and pause/resume/retry/remove/play controls.
- Pinned libtorrent4j 2.1.0-39 core and Android native artifacts for ARM64, ARMv7 and x86_64 emulator builds.
- AES-GCM encryption backed by Android Keystore for torrent magnet source credentials, torrent metadata and fast-resume checkpoints; legacy plaintext magnets are migrated into encrypted source files on load.
- Media3 adaptive offline runtime using a persistent non-evicting cache, persistent download index, bounded parallelism and a dedicated foreground DownloadService for VOD HLS/DASH manifests. It validates HTTPS host allowlists and an expiring authorization reference before enqueue; the reference must come from the server/provider grant flow.
- Native session adapter with an explicit offline-authorization gate, profile-scoped app-private staging, stable job identity, magnet ingestion, metadata acquisition, video-file selection, ignored non-video extras and sequential download priority.
- Persisted transfer index, torrent metadata and periodic fast-resume files; startup reconciliation reattaches eligible active jobs while preserving paused/failed/completed states.
- Transfer snapshots expose selected-file progress and safe local file URIs to the profile-scoped Downloads library. Completed selected files can be opened in the Media3 offline player.
- A process-wide native session is shared by the repository and a foreground data-sync service. User-facing labels remain ordinary download language; seed and peer diagnostics are not shown.
- Free-space checks, safe local-path resolution and automatic pause when a selected release has no supported video payload.
- JNI keep rule and instrumentation tests for native library/session startup and rejection of unauthorized sources.
- CI compiles and assembles the Android instrumentation-test APK as well as the debug app; the new integration code still requires a clean run against the latest branch head.

## Remaining Phase 4 work

- Obtain a clean CI result for the latest branch head, then execute the native JNI smoke test and a locally seeded lawful torrent transfer on an ARM64 device and supported emulator. No real-device transfer result is claimed.
- Validate adaptive HLS/DASH download completion, cache playback, pause/resume and recovery using a lawful VOD fixture. The adaptive runtime has been added but not yet end-to-end exercised.
- Validate pause/resume, cancel/delete, metadata arrival, multi-file selection, hash verification, process death, reboot and stale/corrupt resume-data recovery. Current fast-resume persistence is implemented but not yet proven end-to-end.
- Complete server-issued, expiring provider capabilities and revalidation before enqueue/resume. The current torrent boolean remains a client-side guard; the adaptive path requires a non-empty expiring authorization reference but does not cryptographically verify that reference. Neither is a production authorization boundary yet.
- Add the authorized movie/TV release provider and title/season/episode entry points. No verified provider API or rights-cleared commercial catalogue is configured.
- Add SAF export for completed selected torrent files with copy verification and retained private staging until export succeeds. Current SAF folder selection applies to direct-file downloads; torrent staging remains app-private with verified SAF export available after completion.
- Wire the Media3 HLS/DASH runtime into the authorized provider grant response, Downloads UI and offline playback cache. The runtime currently accepts only an already-authorized source reference and does not itself establish provider rights or support offline DRM licences.
- Implement Android 14+ UIDT scheduling where supported, API 28–33 foreground-service fallback, Android 15 timeout handling and Android 16 quota-aware recovery; the current native service uses a data-sync foreground-service path and must be validated against those platform restrictions.
- Validate offline playback on real movie and TV files, including embedded and external subtitle support, subtitle permission persistence, and playback-position restoration after process death. Next-episode auto-advance still needs episode identity/order metadata in the authorized provider and download queue.
- Validate low storage, network loss, battery saver, notification permission denial, SAF permission revocation, foreground-service timeout behaviour and background execution limits.
- Complete offline player acceptance with real movie/TV files, subtitle/audio support, per-file/profile resume after process death and next-episode identity/order metadata.

## Discovery and rights boundary

No verified universal provider endpoint is configured for downloadable movie/TV releases. FlixQuest is a playback resolver, not a general offline-download grant. Third-party iframe URLs are streaming-only and must never be converted into download sources. Do not scrape public torrent indexes or player pages. Only a Vivid/provider catalogue with explicit offline authorization may supply a source to the engine. Public-domain/Creative-Commons seeded fixtures are used for engineering tests.

## Acceptance gate

Phase 4 does not close until native seeded transfer, file selection, pause/resume, fast-resume recovery, profile isolation, offline playback, storage/lifecycle tests, and provider authorization are demonstrated. A successful APK compile alone is not sufficient.

**No PR is opened until all five phases and their acceptance gates are complete.**
