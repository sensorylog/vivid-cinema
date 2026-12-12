# Vivid Cinema Android download engine

This integration is based on the download components in [Reikai](https://github.com/raman-codes-6368/Reikai) and is adapted for the existing Vivid Cinema website hosted in the native Android WebView.

## Components

- `VividDownloadStore`: Reikai's Media3 download-store architecture adapted for Vivid metadata. It persists direct HTTP, HLS and DASH jobs in Media3's download index and a non-evicting media cache. Per-source request headers are retained with each job. HLS/DASH stream selection follows the requested quality where that rendition exists.
- `VividDownloadService`: Media3 foreground service, persistent progress notification, queued-job recovery, pause/resume/retry and removal.
- `VividTorrentDownloadEngine`: Reikai's libtorrent4j approach adapted into persistent torrent downloads. It queues torrent jobs, selects the requested video file or largest supported video, prioritises the head/tail pieces, records progress and stores completed files in app-private storage.
- `VividTorrentDownloadService`: foreground service for torrent jobs.
- `VividDownloadBridge`: restricted JavaScript interface exposed to the trusted Vivid website origin. It starts jobs, returns progress snapshots, controls jobs and opens completed media.
- `VividOfflinePlayerActivity`: Media3 player for completed cached HTTP/HLS/DASH downloads and completed local torrent files.
- `native-android.js`: Vivid My Downloads page for native Android jobs. The existing title popup and search modal remain the entry point.

## Source selection flow

The Android title download modal calls the existing same-origin `/api/downloads/search` endpoint. Results retain the API's title matching, provider, quality, magnet, file index and web-seed metadata. Torrent results are handed to libtorrent4j; authorised direct-file results are handed to Media3. A torrent is not marked complete until the selected video file is present at its expected size.

## Storage and lifecycle

- HTTP/HLS/DASH cache: app external-files directory `vivid-offline-media` (falls back to app files directory).
- Torrent files: app-private `filesDir/vivid-torrents/<job-id>`.
- Torrent job metadata: app SharedPreferences `vivid_torrent_downloads`.
- No broad external-storage permission is required.
- Torrent jobs are queued one at a time; Media3 allows two concurrent HTTP/HLS/DASH downloads.
- Pausing a torrent retains its partial data. Restart recovery re-adds active magnets to the existing job directory so libtorrent can check and continue existing pieces.

## GPL-3.0 attribution

The adapted implementation is derived from Reikai's `DownloadStore.kt`, `FlixDownloadService.kt`, `TorrentStreamer.kt` and `TorrentFileSelection.kt`. The full GNU GPL v3.0 text and source attribution are included under `android-native/THIRD_PARTY_LICENSES/`. Adapted source files identify Reikai and the modification date in their headers.

## Verification status

The code is committed to `android-native`. APK generation has deliberately been disabled on push and is available only through manual workflow dispatch. This integration has **not yet been compiled or tested on a physical Android device**. Before requesting a test APK, run Android compilation/unit checks and verify a real HTTP/HLS download, a torrent with peers, pause/resume across app restarts, removal, and offline playback.
