# Phase 4 — Android downloads and offline library

**Implementation status:** The native download stack is now wired end-to-end from title discovery to a server-authorized quality selection, then to direct-file, torrent or adaptive HLS/DASH queues. Phase 4 remains in verification: no licensed commercial release catalogue is populated, and seeded-transfer/physical-device acceptance has not yet been demonstrated.
**Branch:** `rebuild/android-native-v1`
**Delivery:** All five phases remain in the single final PR. No early PR or production signing.

## Windows parity carried into Android

The Windows app remains untouched and is the behavioural baseline. Android now has the corresponding native workflow:
- Movie/TV cards request available provider-approved release qualities.
- Users select quality and can choose individual video files from a multi-file/season torrent.
- Direct HTTPS, magnet/torrent and HLS/DASH VOD sources route to the correct native engine.
- Queue status, progress, pause, resume, retry, cancel/remove and offline playback are exposed in normal Vivid language.
- Torrent internals (seeds, peers, trackers and magnet links) are not exposed to users.
- Completed torrent files can be played privately or copied to the chosen SAF folder with size/hash verification.
- Adaptive HLS/DASH downloads appear in My Downloads and play from the persistent cache without network fallback.

## Native implementation

- Direct HTTPS transfers use WorkManager, SQLite job metadata, Android Keystore AES-GCM source encryption, allowlisted HTTPS redirects, Range resume validation, optional SHA-256 integrity verification and private/SAF storage.
- Torrent transfer uses libtorrent4j 2.1.0-39 (MIT) with ARM64, ARMv7 and x86_64 artifacts. It supports magnet metadata acquisition, video-only selection, per-file selection/progress, sequential piece priority, free-space checks, periodic fast-resume checkpoints and process-recreation restore.
- Magnet source credentials, torrent metadata and fast-resume checkpoints are encrypted with Android Keystore AES-GCM. Legacy plaintext magnets are migrated on load; invalidated keys leave recoverable failed entries rather than silently deleting records.
- Android 14+ user-started torrent transfers prefer JobScheduler user-initiated data-transfer jobs with a visible notification. Android 9–13 use the foreground-service fallback. Android 15 data-sync timeout callbacks pause transfers; adaptive Media3 service does the same.
- Media3 HLS/DASH VOD offline downloads use persistent DownloadIndex + non-evicting SimpleCache, one concurrent download, retries and cache-only offline playback. The custom OkHttp/ResolvingDataSource pipeline validates every manifest/segment/key/audio/subtitle request and each redirect against the provider's exact HTTPS host allowlist, refuses non-HTTPS and query/fragment bearer tokens, and disables automatic cross-host redirects. Live and DRM-protected streams requiring an offline licence are rejected.
- The Downloads UI includes adaptive jobs, local cache playback, direct-file playback, torrent file selection, pause/resume/remove, SAF folder selection and verified torrent export.
- Provider release discovery and authorization are integrated through `POST /api/download-authorization`. It verifies Firebase ID token, App Check and the existing active Vivid profile-session claims, checks profile ownership/Kids approval, rate-limits requests, reads server-only Firestore provider records, lists release qualities, issues short-lived HMAC-signed profile-bound grants and revalidates source fingerprints before torrent/direct/adaptive enqueue and manual resume.
- Firestore rules explicitly deny client access to `offlineDownloadAuthorizations`. Provider contract and document schema: [Android offline provider contract](android-native-offline-provider-contract.md).

## Verification still required

- The latest branch CI must complete a clean Kotlin build, unit tests, APK packaging and emulator instrumentation. The previous emulator run failed before tests because the runner disabled hardware acceleration; the workflow now enables Linux hardware acceleration.
- A lawful locally seeded torrent must prove metadata arrival, file selection, actual payload transfer, pause/resume, fast-resume after process recreation and delete on an emulator.
- Direct HTTP tests must cover 200, valid/invalid 206 resume, redirects, source expiry, checksum mismatch, retry and process-death recovery.
- A lawful VOD HLS and DASH fixture must prove manifest/segment download, cache playback, pause/resume, removal and recovery.
- SAF export needs an emulator/device provider test, including permission revocation and partial-copy recovery.
- Physical ARM64 testing is still required for native libtorrent JNI, pause/resume, process death, low storage, battery saver and Android 15/16 background lifecycle. CI packaging of ARM64 libraries is not a physical-device test.
- A licensed commercial movie/TV provider catalogue is not configured. The server contract is ready, but releases appear only after trusted provider/admin records are published. No source is inferred from third-party embeds or scraped public indexes.
- Offline DRM licences are not implemented; DRM-protected HLS/DASH sources remain disabled.
- Next-episode auto-advance still needs episode order metadata from the provider.

## Rights and source boundary

A playable iframe, resolver URL or public-index search result is not an offline grant. Only a Vivid/provider record with explicit offline rights, expiry, source type, exact HTTPS host allowlist and versioned release metadata can authorize a download. Firestore records are server-only. Public-domain/Creative-Commons fixtures may be used for engineering tests; no commercial release should be enabled without provider rights.

## Acceptance gate

Phase 4 closes only after the latest CI passes and lawful seeded/direct/adaptive transfers are exercised end-to-end, including process recovery, per-file selection, SAF export, cache-only playback and lifecycle handling. The provider catalogue must also be populated by a rights-cleared source. A successful APK compile alone is not enough.

**No PR is opened until all five phases and their acceptance gates are complete.**
