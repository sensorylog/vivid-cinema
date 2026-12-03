# Android native download engine — repository audit and technology decision

**Audit date:** 2026-12-03  
**Branch:** `rebuild/android-native-v1`  
**Audited head:** `a161dd52f8c33308f4d62f487cc540cf9729222c`  
**Status:** The audit is complete and the native libtorrent4j runtime is now connected to the repository, profile-scoped Downloads UI and a foreground service. Metadata acquisition, video-only selection, per-file progress, app-private staging and fast-resume checkpoint/restore code are present. Real seeded transfer, process-death/device validation, authorized release discovery, SAF torrent export and HLS/DASH offline remain open.  
**Delivery:** This work remains part of the single final PR containing all five Android rebuild phases. No PR is opened early.

## 1. Repository / PR state

The native rebuild exists on the working branch; there is not yet a pull request for `rebuild/android-native-v1`. The only open repository PR returned by the audit is the older Capacitor foundation PR #338, which is not this native rebuild.

Workflow run `47180028485` completed the Android unit-test and debug-APK assembly steps successfully and uploaded the development APK, but the overall Android job was reported as cancelled during its final cleanup step. The Cloudflare validation job passed. Treat the individual build steps as passed, but do not record the overall workflow as a clean successful run.

## 2. What the native Android branch already contains

### App foundation
- Native Kotlin/Jetpack Compose app shell and navigation.
- Firebase authentication, profiles, Kids controls, catalogue/search, library/watchlist and Premium integration.
- Two separate third-party embed-player WebViews, preserving the Phase 3 website player distinction.
- Media3 playback for supported direct sources and a basic local-file offline player.

### Existing download foundation
Files: `NativeDownloadRepository.kt`, `NativeDownloadsScreen.kt`, `MainActivity.kt`, `CinemaScreens.kt`.

Implemented:
- An explicitly authorized HTTPS-file source contract with content identity, allowlisted hosts, expiry, optional SHA-256, restricted headers and optional SAF destination.
- WorkManager queue for direct-file transfers.
- SQLite job metadata.
- AES-GCM encrypted source metadata using Android Keystore.
- HTTP Range resume validation, redirect host checks, foreground progress notification and integrity verification.
- App-private storage and user-selected SAF destination.
- Basic local Media3 playback after a direct-file download completes.

The native transfer path now adds:
- Pinned libtorrent4j core and ARM64, ARMv7 and x86_64 native artifacts.
- A process-wide session adapter connected to NativeDownloadRepository.
- Profile-scoped job identity and persisted job index.
- Magnet metadata acquisition, video file discovery, non-video file exclusion, sequential file-piece priority and per-file progress.
- Periodic fast-resume checkpoints, persisted torrent metadata and restart reattachment.
- Pause/resume/cancel/delete controls and foreground data-sync service ownership.
- Completed selected files exposed to the offline Media3 player through canonicalized app-private file URIs.
- Free-space checks and a user-facing UI that hides seeds, peers and torrent-client details.

Still not implemented or not yet verified:
- No movie/TV release discovery endpoint or title/season/episode download entrypoint is configured.
- The current boolean authorization gate is only a client-side guard; it is not a substitute for a server-issued, expiring provider capability and server-side revalidation on resume.
- No actual seeded transfer has yet demonstrated metadata, file selection, transfer, fast-resume and recovery together on an emulator or physical ARM64 device.
- No SAF export path exists for completed torrent files; torrent staging remains app-private.
- No Media3 offline HLS/DASH pipeline exists.
- No complete Android UIDT / foreground-service timeout / reboot lifecycle acceptance has been recorded.
- No Android next-episode auto-advance has been validated for downloaded TV files.

## 3. Windows behaviour used as the parity baseline

Files inspected: `desktop/download-engine.cjs`, `scripts/downloads/desktop-offline.js`, `scripts/downloads/offline-playback.js`, `my-downloads.html`, `docs/windows-phase-1-baseline.md`, and `docs/windows-offline-player-audit.md`.

Windows currently uses:
- WebTorrent 1.9.7 for transfer and `torrent-search-api` 2.1.4 for public-provider release discovery.
- Seven fallback tracker URLs.
- Search results with release title, provider, size, seeders, peers and magnet resolution.
- Movie and TV workflows, including season/episode selection and a batch queue of up to five selected movie/episode releases.
- Video-payload selection: retain video files and deselect samples, NFOs, artwork and other non-video extras when video files are present.
- Per-profile download folders and profile-scoped persisted metadata.
- Queued/downloading/verifying/paused/completed/failed states, progress, speed, peers, ETA, pause/resume/cancel/retry and error reporting.
- Resume by reattaching to the saved WebTorrent data store and verifying the existing data.
- A multi-file offline library with per-file playback positions.
- An in-app offline player with custom controls, seeking, speed, fullscreen/windowed cinema mode, supported audio/text track selection, external SRT/VTT/ASS/SSA subtitles, subtitle preferences, chapters and media diagnostics.

Important distinction: the Windows CI seeded-torrent test proves a local generated test torrent can transfer. It does not establish rights to download arbitrary commercial catalog titles, nor does it prove Android ABI, lifecycle, storage or codec compatibility.

## 4. Torrent engine research and decision

### Recommended native engine: libtorrent4j 2.1.0-39

Use the native Kotlin/Java binding directly rather than trying to run the Electron/WebTorrent Node.js implementation inside Android.

Why:
- The upstream project publishes Android ABI-specific artifacts and documents support for `armeabi-v7a`, `arm64-v8a`, `x86` and `x86_64`.
- The project documents sequential downloading, queueing/prioritization, file selection, fast-resume support, magnet links, DHT, peer exchange, uTP, BitTorrent v2 and WebTorrent support.
- The current release notes identify version `2.1.0-39`, Android API 28 or newer, NDK r29, OpenSSL 3.5.5 and Boost 1.90.0. The Android app's current minSdk is 28, so the stated minimum aligns.
- The core and Android architecture artifacts are published under `org.libtorrent4j`; the upstream README requires selecting Android artifacts for the ABIs actually packaged.
- The upstream project is MIT-licensed, making it a materially cleaner integration choice than embedding a complete GPL torrent client.

**Decision:** libtorrent4j 2.1.0-39 is the selected and initially integrated native engine. The branch pins the core plus ARM64, ARMv7 and x86_64 artifacts, includes the JNI keep rule and MIT notice, and has a guarded session adapter. This is not yet proof of a successful end-to-end transfer or physical-device compatibility; seeded transfer tests and ABI validation remain required.

### Alternatives reviewed
- **LibreTorrent:** a mature, actively maintained Android torrent client with file selection, sequential playback, DHT/PEX, BitTorrent v2, storage controls and libtorrent4j underneath. It is GPL-3.0-or-later. Use it as a feature/UX reference, not as copied app code or a bundled client unless Vivid deliberately accepts the corresponding GPL obligations.
- **SimpleTorrent:** a recent Jetpack Compose learning/reference project built on libtorrent JNI. Its README demonstrates magnet and WebTorrent support, sequential ExoPlayer playback, persistent resume data, file-level progress, peer details and subtitle selection. It is useful as an implementation reference, but it is not a different or more mature transfer engine; it also uses libtorrent.
- **TorrentStream-Android:** an older streaming wrapper around libtorrent4j. It adds no compelling engine advantage over using the current binding directly.
- **Keep WebTorrent on Windows:** the Electron implementation remains unchanged. Reusing its Node/Electron module inside a Kotlin app would create an unnecessary runtime/bridge and packaging burden rather than a clean native Android implementation.

## 5. Discovery is a separate product/backend dependency

The torrent engine and the release catalogue are different systems.

The Windows app's `torrent-search-api` enables public torrent providers. The native branch's existing `android-native-download-source-policy.md` deliberately requires a rights-cleared Vivid/provider catalogue and rejects public-index results as proof of download rights. The existing `offline-provider-research.md` also records that:
- FlixQuest's published API is a playback resolver and does not publish a general offline-download endpoint or offline permission field.
- Cloudflare Stream/Mux/Vimeo/Dailymotion can provide downloads for content owned or managed by the corresponding account, but they are not universal TMDB movie/TV torrent catalogues.
- There is no verified universal public API in the reviewed sources that maps arbitrary TMDB movies/episodes to downloadable assets with offline-storage rights.

Therefore:
- Do not port `torrent-search-api` public-index scraping into the APK.
- Do not scrape iframe players, extract hidden media URLs, bypass DRM/paywalls/CAPTCHAs or infer download permission from a playable URL.
- Build a typed release-discovery adapter backed by a Vivid/provider endpoint that returns only releases the provider is authorized to distribute offline. It should return title/media identity, provider, quality, size, seeders/peers where available, infohash/magnet, expiry and a server-issued rights/entitlement capability.
- Require server verification of Firebase UID, active profile, Kids policy, entitlement, asset rights, provider and capability expiry before a torrent can start or resume.
- The actual provider endpoint and its rights-cleared movie/TV catalogue remain a blocker until the provider supplies that contract. The client can still be fully engineered and tested with locally seeded public-domain/Creative-Commons fixtures.

This is the one material difference from the Windows baseline that cannot safely be solved by swapping torrent libraries: the Windows public-index discovery behaviour is not a download-rights system.

## 6. Target Android architecture

### A. Native torrent runtime
- Add a lazy-loaded `TorrentEngine` adapter around libtorrent4j; do not load JNI on cold app launch.
- Own one durable native session through an Android service boundary, not a Compose screen or WorkManager worker.
- Configure DHT, trackers, peer exchange, uTP and connection/cache limits deliberately; expose tracker/DHT errors as useful diagnostics.
- Parse only server-authorized magnet/infohash values. Acquire metadata asynchronously, expose file entries, validate paths and sizes, and default-select video files while allowing per-episode selection.
- Keep transfer, hashing, alert handling and resume-data persistence off the main thread.
- Prevent completed torrents from remaining active seeds unless the relevant rights capability expressly allows seeding.

### B. Durable jobs and recovery
Use Room (or a versioned, transaction-safe migration of the current SQLite schema) for job state. Persist:
- Stable job ID, Firebase UID and active Vivid profile ID.
- TMDB/content identity, movie/TV season/episode metadata and selected release identity.
- Provider rights-capability reference and expiry; encrypted magnet/source locator.
- Infohash, private staging directory, selected file indices, file metadata and completion state.
- Transfer status, verified bytes/progress, speed/peer snapshots, error and timestamps.
- Fast-resume data stored as a file under app-private storage, not a giant database blob; persist it on libtorrent resume-data alerts and at controlled checkpoints.

On restart, restore the native session and resume data, reconcile actual files/pieces with job rows, and never reset verified progress to zero while the engine is rescanning. Revalidate the provider capability before resuming an expired/revoked job.

### C. Android transfer lifecycle
- Use Android 14+ User-Initiated Data Transfer (UIDT) JobScheduler jobs for user-started long transfers where supported.
- Use a compliant foreground-service fallback on API 28–33; implement Android 15 timeout handling and Android 16 job-quota-aware scheduling.
- Use WorkManager for deferred cleanup, export, reconciliation and retry scheduling—not as the sole long-lived BitTorrent session owner.
- Show an ongoing, cancellable notification with title, progress, speed/state and controls. Handle process death, reboot, network loss, metered/Wi-Fi preference, battery saver and notification permission denial explicitly.
- Keep the active torrent session alive only while there are active jobs; release native resources cleanly when the queue is idle.

### D. Storage
- Use app-private storage as the torrent staging location and default offline library.
- SAF is an export/library destination, not an assumption that arbitrary document providers support libtorrent's random-access filesystem operations.
- Copy completed selected files to SAF with size/integrity verification, retain the private copy until export is confirmed, and handle revoked URI grants without corrupting the torrent store.
- Check free disk space before adding and while transferring; prevent path traversal, symlink escape, duplicate collisions and unbounded cache growth.

### E. Release discovery and movie/TV UX
- Create a typed `AuthorizedReleaseProvider` interface and a Cloudflare API contract; do not couple UI to a particular index or torrent engine.
- Search from movie and TV title details; for TV, load seasons/episodes and allow a single episode, multiple episodes or a season-pack release.
- Present release quality, size, provider, seeds/peers, language/codec/container when known, and a clear authorization/availability state.
- Preserve batch selection, duplicate prevention, job grouping, queue priority and the Windows workflow's useful feedback.
- Do not show a fake Download button when no authorized provider is configured; show a clear unavailable-provider state instead.

### F. Offline library and player
- Group completed downloads into Movies and TV / Show / Season / Episode.
- Retain all selected video files from multi-file releases and expose them individually.
- Use Media3 for local playback and supported progressive/HLS/DASH offline content; implement playback-position persistence per job/file/profile.
- Add mobile-first controls, track selection where Media3/device support it, external subtitle loading for downloaded/authorized subtitle files, speed, seek, fullscreen/orientation, resume and next episode.
- Use capability checks and clear fallback errors for unsupported codecs; do not claim universal MKV/codec compatibility. Keep a compatibility engine as a separately measured option if Media3 cannot meet the real device matrix.

## 7. Phase 4 implementation sequence

1. Pin libtorrent4j 2.1.0-39 core and required ABI artifacts; add R8/JNI keep rules and license notices; make the existing smoke test compile and run.
2. Implement a small native session service and a seeded local-torrent proof of concept before connecting UI.
3. Implement metadata/file selection and multi-file video selection, with unit tests.
4. Implement durable fast-resume persistence, restart reconciliation, pause/resume/cancel/delete and per-profile storage.
5. Implement UIDT/foreground execution, notification controls, network/battery handling and lifecycle recovery.
6. Implement authorized release-provider API contract and UI integration; use lawful seeded fixtures in CI.
7. Upgrade offline library and Media3 local playback; add progress, subtitles/tracks, next episode and per-file state.
8. Implement Media3 HLS/DASH offline downloads only for providers that explicitly grant offline rights and any required offline DRM licence.
9. Run ABI/JNI, seeded torrent, process death, reboot, SAF, storage, low-memory and physical-device tests.

## 8. Acceptance tests before Phase 4 closes

- CI builds the debug APK with the selected JNI libraries and verifies the exact packaged ABIs.
- Instrumented JNI load test passes on a physical ARM64 device and supported emulator ABIs.
- Seeded local torrent tests cover magnet metadata, tracker/DHT discovery, multiple files, video-only selection, full transfer, pause/resume, fast-resume restore, cancellation and deletion.
- Kill/restart the process during metadata acquisition, active transfer, verification and SAF export; verify durable recovery.
- Verify network changes, no peers, corrupt pieces, invalid magnets, expired capabilities, revoked profile, low storage, SAF permission revocation and duplicate jobs.
- Verify offline playback without network, per-file position restore, subtitle/audio selection where supported and next episode.
- Verify Android 14 UIDT, Android 15 foreground-service timeout behaviour, Android 16 scheduling constraints and battery-saver behaviour.
- Direct HTTP 200/206 resume, redirect allowlist, expiry, checksum and SAF export tests remain green.
- All tests use lawful public-domain/Creative-Commons test torrents or Vivid-owned test assets. No commercial movie/TV torrent fixture is used.

**Phase 4 remains open until the implementation and evidence above exist. A successful compile alone is not acceptance.**


## 9. Latest implementation addendum — 2026-12-03

The audit above records the initial engine decision and earlier gaps. The branch has since added the following:

- Server-side `/api/download-authorization` with Firebase ID token + native App Check verification, server-only Firestore provider records, release-quality listing, profile-bound HMAC grants and source-version revalidation. Firestore rules deny client reads/writes to provider rights records.
- Home/Search quality picker connected to authorized direct-file, magnet/torrent and HLS/DASH download enqueue.
- Direct-file credentials now carry encrypted server grants and are reauthorized against the selected release before manual resume.
- Torrent source records persist release IDs and source fingerprints; resume requests a fresh provider grant and rejects a changed source. Magnet links, .torrent metadata and fast-resume checkpoints are encrypted with Android Keystore AES-GCM. Legacy credentials are migrated; invalidated keys fail visibly.
- Torrent UI now exposes per-video-file selection for multi-file releases/season packs. It still excludes non-video extras and does not expose peer/seed internals.
- Media3 HLS/DASH VOD downloads now use persistent DownloadIndex + SimpleCache and appear in My Downloads; offline player reads the cache without network fallback. DRM/live sources are rejected; stable manifest URLs are required.
- Android 14+ user-initiated transfer JobService is preferred for user-started torrent jobs; Android 9–13 retain the foreground-service fallback. Android 15 timeout handlers pause native and adaptive work.
- Completed torrent files have a verified SAF export path. Adaptive cache remains app-private.
- Emulator instrumentation now includes encrypted source-at-rest and engine-recreation/expired-grant checks. The workflow has been adjusted to enable Linux hardware acceleration after the earlier emulator failed to boot with acceleration disabled.

The provider schema and operational setup are documented in [android-native-offline-provider-contract.md](android-native-offline-provider-contract.md). No provider catalogue is populated by this change, so no commercial movie/TV release can be discovered until a rights-cleared provider/admin publishes valid Firestore records.

**Verification caveat:** the prior Android build step and APK upload passed, but its emulator stage failed before tests because the emulator could not boot with `-accel off`. The updated workflow must pass on the latest branch head. No actual seeded payload transfer or physical ARM64 run is claimed. Phase 4 and Phase 5 remain open until those acceptance gates are evidenced.
