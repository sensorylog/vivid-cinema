# Phase 4 — Android downloads and offline library

**Status:** Native direct-file foundation exists; Windows-equivalent torrent discovery and transfer are now required implementation work. Phase 4 is **not complete**.
**Branch:** `rebuild/android-native-v1`
**Delivery:** All five phases remain in one final PR.

## Required product behaviour

The Android APK must bring the Windows app's movie and TV download workflow to Android and improve it for mobile. Users must be able to find movie/TV releases, select a release, download it, manage the transfer, and play completed content inside Vivid. A queue that remains empty because no hypothetical authorized direct URL has been wired is not an acceptable implementation.

## Windows reference contract inspected

The existing Windows engine is `desktop/download-engine.cjs`, with its UI in `scripts/downloads/desktop-offline.js`. It uses WebTorrent 1.9.7 and `torrent-search-api` 2.1.4. Behaviour to preserve in the native Android implementation:

- Search movie/TV releases through the same discovery concept and present release title, provider, size, seeders and peers.
- Start from a selected magnet URI; keep search-result identity separate from untrusted display text.
- Use tracker/DHT discovery and the Windows fallback-tracker behaviour where compatible.
- Select video payloads and deselect non-video extras; retain all video files in season packs and multi-file releases.
- Persist each job, media identity, progress, selected files, status and playback position, scoped to the active Vivid account/profile.
- Support queued/downloading/verifying/paused/completed/failed states, progress, speed/peer status, pause, resume, retry, cancel and remove.
- Recover interrupted jobs and reattach to existing torrent data without losing verified pieces.
- Present completed playable files in a movie/TV offline library and play them inside Vivid.
- Keep Windows runtime code, dependencies, download state and packaging untouched.

## Android implementation already present

- Native direct HTTPS transfer queue using WorkManager.
- SQLite job metadata and AES-GCM encrypted source credentials backed by Android Keystore.
- HTTPS allowlisting, redirect validation, HTTP Range resume and optional SHA-256 verification.
- Private app storage and a user-selected Storage Access Framework folder.
- Local Media3 playback for completed direct files.

These are useful additional capabilities, but they do not replace the Windows torrent workflow. The existing third-party iframe embeds are streaming surfaces; do not scrape their player pages or pretend an iframe URL is a downloadable media file.

## Required native torrent implementation

- Use libtorrent4j as the current native-engine candidate, with Android ABI artifacts selected deliberately and the JNI runtime verified on supported ABIs.
- Implement a Kotlin torrent engine adapter with a durable session, magnet parsing, tracker/DHT setup, metadata acquisition, video-file selection, multi-file downloads, progress/speed/peer reporting, pause/resume, cancellation and resume-data persistence.
- Implement the Android release-search adapter equivalent to the Windows `torrent-search-api` workflow. Do not bundle Node.js or attempt to run the Electron/WebTorrent module inside Android. Keep discovery/provider code isolated so providers can be maintained without changing the transfer engine.
- Scope torrent jobs and playback history to the active Vivid profile.
- Support both private app storage and SAF destinations; preserve the native engine's required filesystem paths and reconcile completed files into the selected destination safely.
- Use Android's appropriate user-visible foreground execution for active transfers, with network/battery-aware scheduling and clean recovery after process death/reboot.
- Keep only video payloads selected by default, but allow the user to choose individual episodes/files before starting a season pack.
- Never block the UI while the native engine is resolving metadata, hashing pieces or saving resume data.

## Offline playback and upgraded mobile experience

- Play downloaded movie files and episodes inside Vivid, with saved playback position, subtitle/audio track selection where supported, playback speed, seek controls, fullscreen/orientation handling and next-episode navigation.
- Use Media3 for supported formats and evaluate an in-app codec compatibility fallback for formats that the device decoder cannot play. Do not launch an external player as the normal path.
- Organize downloads by Movies and TV, then by show/season/episode; provide search, sort, storage usage, per-job progress and useful recovery/error states.
- Keep streaming and downloads as separate provider capabilities. Existing third-party iframe streaming remains the Phase 3 embed implementation; it must not be treated as a download source.

## Validation required before Phase 4 closes

1. Unit tests for release normalization, video-file selection, state transitions, profile isolation and resume-data persistence.
2. Seeded local-torrent integration tests for magnet metadata, multi-file video selection, full transfer, pause/resume, cancellation and restart recovery.
3. Instrumented JNI load tests on every packaged ABI; at minimum test a physical ARM64 device.
4. Process death, reboot, network loss, storage permission revocation, low-storage and Android foreground/background restrictions.
5. Verify that completed downloads play offline inside Vivid, including representative MP4 and MKV samples and audio/subtitle tracks.
6. Keep direct-file HTTP 200/206 resume, redirect, expiry, integrity and SAF tests.
7. Do not mark Phase 4 complete based only on a successful APK compile. Physical-device and seeded-transfer evidence are required.

**No PR is opened until all five phases and their acceptance gates are complete.**