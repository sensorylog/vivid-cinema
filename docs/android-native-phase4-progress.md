# Phase 4 — Android downloads and offline library

**Status:** Direct HTTPS downloads have a Netflix-inspired UI. The native libtorrent4j dependency and guarded JNI session adapter are now in the branch, with instrumentation tests added. Phase 4 remains **open**: CI/device execution, complete queue integration, authorized title/release provider, torrent metadata/file selection/resume persistence, HLS/DASH offline, and full player parity remain unfinished.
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
- Native session adapter with explicit offline-authorization gate, safe per-content staging paths, magnet ingestion, start/pause/resume/stop lifecycle, and pause-on-completion so completed transfers do not silently remain active for upload.
- JNI keep rule and on-device instrumentation tests for native library/session startup and rejection of unauthorized sources.
- CI now compiles and assembles the Android instrumentation-test APK in addition to the debug app.

## Remaining Phase 4 work

- Run CI cleanly and execute instrumentation tests on emulator and a physical ARM64 Android device. The latest workflow attempt was cancelled before the Android SDK setup; no passing JNI result is claimed.
- Integrate native session lifecycle with a durable Android transfer service and the existing download job database.
- Persist/restore native fast-resume data, per-profile ownership, content identity, selected file indices, and per-file progress across process death/reboot.
- Implement torrent metadata acquisition, file listing, video-only selection, sequential playback prioritization, pause/resume/cancel/retry and integrity verification.
- Build the title/movie/TV/season/episode download entry points against a rights-cleared provider catalogue.
- Implement Media3 offline HLS/DASH with provider authorization and any required offline DRM licence.
- Validate offline playback on real movie and TV files, including embedded and external subtitle support, subtitle permission persistence, and playback-position restoration after process death. Next-episode auto-advance still needs episode identity/order metadata in the authorized provider and download queue.
- Validate low storage, network loss, battery saver, SAF permission revocation, Android 14+ UIDT and foreground-service lifecycle constraints.

## Discovery and rights boundary

No verified universal provider endpoint is configured for downloadable movie/TV releases. FlixQuest is a playback resolver, not a general offline-download grant. Third-party iframe URLs are streaming-only and must never be converted into download sources. Do not scrape public torrent indexes or player pages. Only a Vivid/provider catalogue with explicit offline authorization may supply a source to the engine. Public-domain/Creative-Commons seeded fixtures are used for engineering tests.

## Acceptance gate

Phase 4 does not close until native seeded transfer, file selection, pause/resume, fast-resume recovery, profile isolation, offline playback, storage/lifecycle tests, and provider authorization are demonstrated. A successful APK compile alone is not sufficient.

**No PR is opened until all five phases and their acceptance gates are complete.**
