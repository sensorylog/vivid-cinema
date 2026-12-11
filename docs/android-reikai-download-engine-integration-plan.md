# Reikai download-engine integration plan

## Target branch

- Base: `android/v2-download-engine-cleanup`
- Integration branch: `android/reikai-download-engine-integration`
- Current base commit: `37f8b4c9a789f6d6da73431320b175cf914fe3a8`
- Existing cleanup PR #637 remains open and unmerged.

## Scope

Android-native Vivid only. The APK bundles shared title/app-shell scripts, so those files may receive Android-only conditional hooks for the native download bridge and episode buttons. Do not change browser/desktop download adapters, the Windows/Electron app, or the Windows download engine.

## Upstream implementation to port

Use the user's authorized Reikai repository, `raman-codes-6368/Reikai`, as the source implementation:

- `DownloadStore.kt`: Media3 DownloadManager, persistent DownloadIndex, non-evicting offline cache, per-request headers, direct/HLS/DASH downloader selection, adaptive manifest inspection and quality stream-key selection, metadata persistence, list/pause/resume/remove.
- `FlixDownloadService.kt`: foreground download service and progress notification.
- Reikai's Media3 dependency declarations and manifest service registration, adapted to Vivid's Android SDK, package and existing dependencies.

Do not import Reikai's unrelated streaming/source-plugin, anime, torrent, or app-specific systems.

## Vivid integration design

1. Keep `DownloadAuthorizationRepository` as the authority for approved offline releases. It already lists releases, obtains profile-bound grants and revalidates grants.
2. Replace the no-op `NativeDownloadRepository` facade with a Vivid adapter over the ported Reikai engine.
3. Accept only authorized direct HTTPS, HLS and DASH grants. Do not add local/public-index discovery or magnet/torrent routes.
4. Validate grant expiry, source expiry, HTTPS scheme, allowed hostnames and redirects before enqueue. Request a fresh server authorization before resuming persisted jobs after process recreation; never treat a stored URL or expired grant as permanent authorization.
5. Persist Vivid content ID, profile ID, release ID, title/episode label, quality, MIME type and request headers alongside each Media3 DownloadRequest. Prefix cache keys with the profile ID, filter the queue by active profile, and pause other profiles' pending transfers on profile changes.
6. Preserve the existing Vivid in-app offline player and connect completed Media3 downloads/cache entries to it.
7. Replace the temporary pause notice in My Downloads with a real queue/library view using the Reikai state model: queued, downloading with progress, paused, completed, failed, retry/resume and delete.
8. Preserve the existing movie, season and episode download entry points and quality-selection dialog. The approved release list remains the discovery/search layer; the transfer engine only handles the selected source URL.

## Dependencies and Android lifecycle

- Add only the Media3 database, HLS and DASH modules required by the copied engine; keep the existing ExoPlayer and OkHttp datasource dependencies.
- Register the download service and the minimum foreground-service/notification permissions required by the target SDK.
- Review Android 14+ user-initiated transfer requirements and Android 15/16 foreground-service/job limits before finalizing the service lifecycle. Do not assume Reikai's existing foreground-service declaration is sufficient for every target OS version.
- Keep the cache non-evicting for completed offline content, but add storage checks and safe deletion so the app does not silently exhaust device storage.

## Acceptance checks

- Debug APK compiles on the integration branch.
- Unit tests cover source type routing, host/redirect validation, grant expiry/revalidation, stable job IDs, quality selection, metadata round-trip and queue state mapping.
- Instrumented/fixture tests cover direct-file, HLS and DASH downloads, pause/resume, failed retry, process restart and offline playback.
- No torrent code or dependency is added.
- Windows files and browser/desktop download adapters remain unchanged; shared scripts change only behind Android-native guards.
- No APK release and no PR merge until CI and device verification pass.

## Upstream attribution and permission record

The user reports receiving direct permission from the Reikai repository owner to reuse the implementation. Preserve upstream copyright/license notices and record the permission scope in the project notices before distributing a build. If the owner grants a separate license or waiver, retain that written authorization with the project records.
