# Phase 4 — Android downloads and offline library

**Status:** Direct-file foundation exists. Native torrent runtime, authorized release discovery, complete offline player parity and device-level recovery are not implemented. Phase 4 is **not complete**.
**Audit:** [Android native download engine audit](android-native-download-audit.md)
**Branch:** `rebuild/android-native-v1`
**Delivery:** All five phases remain in one final PR.

## Required product behaviour

The Android APK must bring the Windows app's movie and TV download workflow to Android and improve it for mobile. Users must be able to discover an authorized release, select movie/episode/season-pack files, download and manage the transfer, and play completed content inside Vivid.

## Windows reference behaviour

The Windows implementation is in `desktop/download-engine.cjs` and `scripts/downloads/desktop-offline.js`. It uses WebTorrent 1.9.7 and `torrent-search-api` 2.1.4. It supports release search, movie/TV selection, season/episode batches, video-only payload selection, per-profile storage, peer/speed/ETA reporting, pause/resume/cancel, restart recovery and multi-file offline playback.

The Windows UI/player also includes per-file playback positions, subtitle parsing and preferences, supported track selection, seeking, speed, fullscreen/windowed cinema mode, chapter support and media diagnostics. See `docs/windows-offline-player-audit.md`.

## Android implementation already present

- Native direct HTTPS transfer queue using WorkManager.
- SQLite job metadata and AES-GCM encrypted source credentials backed by Android Keystore.
- HTTPS allowlisting, redirect validation, HTTP Range resume and optional SHA-256 verification.
- Private app storage and a user-selected Storage Access Framework destination.
- Basic local Media3 playback for completed direct files.

The current Downloads tab only manages already-enqueued direct-file jobs. It has no movie/TV release search, magnet handling, torrent runtime, season-pack file picker or connection to the title/episode download flow. The Gradle build does not currently declare libtorrent4j. The existing instrumentation smoke-test source imports its JNI class but has not proven that the dependency is packaged or loadable.

## Torrent engine decision

Research selected **libtorrent4j 2.1.0-39** as the Android native engine candidate. It is a Java/JNI binding to libtorrent with Android ABI artifacts, file selection, sequential downloading, queue/priorities, fast-resume, DHT/PEX, uTP, BitTorrent v2 and WebTorrent support. The release requires Android API 28+, matching this app's current minSdk. The project is MIT-licensed.

LibreTorrent is a strong feature reference but GPL-3.0-or-later; SimpleTorrent is a useful modern Compose/JNI example but uses the same underlying libtorrent engine and is not a stronger alternative. Neither app should be embedded or copied into Vivid. See the full research and compatibility decision in `docs/android-native-download-audit.md`.

**Important:** the library has been selected for implementation, but it has not yet been added to Gradle or integrated into the app.

## Release discovery and rights boundary

The Windows version uses public torrent-index providers. The native branch's locked `android-native-download-source-policy.md` requires a rights-cleared Vivid/provider catalogue and rejects public-index search results as proof of offline rights. Existing provider research found no verified universal TMDB movie/TV offline-download API; FlixQuest's published contract is a playback resolver, not a general offline-download grant.

Therefore Android will use a typed, server-authorized release-provider API—not scrape public torrent indexes, iframe pages or hidden player URLs. The endpoint must verify Firebase UID, active profile, Kids restrictions, entitlement, asset rights, provider and capability expiry before returning a magnet/infohash. The actual rights-cleared provider endpoint/catalogue is not configured yet and remains a blocker to live movie/TV release search. Seeded public-domain/Creative-Commons torrents will be used for engineering tests.

## Required native torrent implementation

- Add libtorrent4j 2.1.0-39 core and the selected Android ABI artifacts, JNI/R8 keep rules and license notices.
- Implement a lazy-loaded native session service, magnet parsing, metadata acquisition, DHT/tracker setup, file selection, progress/speed/peer reporting, pause/resume/cancel and fast-resume persistence.
- Persist job, profile, content identity, infohash, selected file indices, state and resume data; reconcile files and verified pieces after process death/reboot.
- Use Android 14+ User-Initiated Data Transfer jobs for user-started long transfers where supported; use a compliant foreground-service fallback on API 28–33. WorkManager remains useful for reconciliation and deferred tasks, not as the sole long-lived torrent session.
- Use private app storage as the torrent staging path. Export completed files to SAF with verification; do not assume arbitrary SAF document providers support libtorrent random-access writes.
- Integrate title/movie/TV search, release cards, season/episode and multi-file selection, batch queue, duplicate prevention and profile-scoped job management.
- Keep the Windows app and all Windows runtime files/dependencies untouched.

## Offline playback and upgraded mobile experience

- Group completed items into Movies and TV / Show / Season / Episode.
- Retain and expose every selected video file from multi-file releases.
- Use Media3 for local files and supported offline HLS/DASH/progressive assets.
- Persist playback position per profile/job/file; add audio/subtitle selection where supported, external subtitles, speed, seek, fullscreen/orientation and next-episode navigation.
- Provide codec capability checks and honest errors; do not claim universal MKV/codec compatibility.
- HLS/DASH downloads require an explicit provider offline grant and any required offline DRM licence.

## Validation required before Phase 4 closes

1. Unit tests for release normalization, video-file selection, state transitions, profile isolation and resume-data persistence.
2. Seeded local-torrent integration tests for magnet metadata, multi-file selection, complete transfer, pause/resume, fast-resume restore, cancellation and restart recovery.
3. Instrumented JNI load tests on each packaged ABI; at minimum a physical ARM64 device.
4. Process death/reboot, network loss, battery saver, low storage, invalid magnet, expired capability and SAF permission revocation tests.
5. Verify completed downloads play offline inside Vivid, including representative MP4/MKV samples, playback-position restore and supported audio/subtitle tracks.
6. Keep direct-file HTTP 200/206 resume, redirect, expiry, integrity and SAF tests.
7. Validate Android 14 UIDT, Android 15 foreground-service timeouts and Android 16 scheduling limits.
8. Use only lawful public-domain/Creative-Commons seeded fixtures or Vivid-owned test assets.

**No PR is opened until all five phases and their acceptance gates are complete. A successful APK compile alone does not close Phase 4.**
