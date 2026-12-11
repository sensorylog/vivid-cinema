# Phase 4 — Android downloads and offline library

**Status: legacy transfer engine removed from the V2 cleanup branch.** The previous direct-file WorkManager worker, public-index torrent discovery, libtorrent4j runtime, adaptive Media3 download manager, transfer services and native WebView download bridge are disabled/removed. No replacement transfer engine is installed yet.

The native app, account/catalogue/profile flows and website WebView shell remain in place. My Downloads now reports that downloads are paused during the engine replacement and can still open an existing local video file in Vivid's Media3 offline player. Existing files are not deleted by this code cleanup.

## Preserved for the replacement

- Media3 ExoPlayer local-file playback and per-profile playback-position persistence.
- The Vivid server-side offline authorization client and typed grant model. These are authorization primitives, not a transfer engine.
- Movie/TV content identity helpers and title-page entry points, which now fail closed with a clear paused message.
- Website browser download modules and Windows Electron/WebTorrent code are not modified by this Android-only branch.

## Removed from Android runtime

- Direct HTTP transfer worker, retry/resume queue, SQLite download-job persistence and Android Keystore transfer-source persistence.
- Device-local public torrent index discovery and its unauthenticated enqueue path.
- libtorrent4j JNI engine, engine provider, crash guard and torrent metadata/resume state.
- Media3 HLS/DASH persistent DownloadManager/cache transfer service.
- Android foreground transfer service, Android 14+ user-initiated transfer JobService, transfer manifest permissions and download-only Gradle dependencies.
- Android WebView bridge commands that searched releases or enqueued native transfers.

## Replacement acceptance gates

1. Define one Android-owned download coordinator; no browser adapter or WebView message may start a transfer.
2. Require a provider-approved source and server-issued, profile-bound offline authorization before enqueue and resume.
3. Use Android 14+ user-initiated data-transfer jobs for long downloads started by the user where applicable; keep shorter deferrable work on WorkManager and obey Android 15/16 quotas.
4. Persist jobs and partial files safely, recover after process death, and verify resume/integrity before marking a file complete.
5. Route completed authorized files to the preserved in-app Media3 player. Add adaptive offline playback only with an explicit provider contract.
6. Validate lawful seeded fixtures, process recovery, network loss, low storage, notification behavior and physical Android 16 devices before accepting the engine.
7. Run Android build/tests plus website and Windows regression suites. The website and Windows runtime must remain unchanged.

A successful compile alone is not device acceptance. This cleanup branch does not publish an APK or release.
