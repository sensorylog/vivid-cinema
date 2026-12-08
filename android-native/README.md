# Vivid Cinema — Native Android APK

The native Android application lives in `android-native/`. It is the Android APK implementation for Vivid Cinema; the website and desktop app remain separate products.

All Android APK work is being delivered through one universal working branch, `android/universal-release`, and one draft PR targeting `main`. Phase 1 and Phase 2 must stay in that same PR.

## Locked two-phase plan

### Phase 1 — stability and download engine

- Audit the native Kotlin app, its lifecycle, the libtorrent JNI boundary, background execution, storage and release packaging.
- Prevent duplicate asynchronous torrent adds when JobScheduler recovery races initial enqueue.
- Make selecting an existing paused or failed release an actual retry, not an idle-row return.
- Serialize startup crash recovery with explicit user retries so an interrupted transfer is not automatically replayed.
- Capture Android process-exit reasons and a bounded native trace for user-controlled sharing from Downloads.
- Construct the JNI-backed `SessionManager` lazily from the background transfer path, not while the Activity creates its repository.
- Pin AndroidX DataStore to the 16 KB-compatible release and verify 64-bit ELF LOAD and GNU_RELRO alignment.
- Validate the engine on API 28 and API 36 emulators, including the local web-seed transfer fixture.

A passing emulator test is not proof of a real peer-to-peer transfer on a physical ARM64 phone. Physical-device validation remains required before merge.

### Phase 2 — integration and production readiness

The Android app compiles against Android SDK 37.1 because the pinned AndroidX/Compose artifacts require it, while `targetSdk` remains 36 so Android 17 runtime behavior changes are not opted into. CI still tests on Android 16 (API 36) and the minimum supported API level.

Implemented in the universal branch:

- The Gradle Android build generates the website bundle from the same checked-out Vivid repository revision and packages those current static assets into the APK.
- The current title-page Download action passes title ID, media type, title and anime identity to the native release picker; browser and desktop download behavior remains unchanged.
- Native Downloads displays torrent/direct/adaptive transfer snapshots, progress, file selection, pause/retry/remove/export actions, and All / In progress / Offline filters. Completed media opens in the in-app Media3 Offline player.
- Downloads has an explicit return path and layered glass-style surfaces; offline playback retains position, speed and subtitle preferences.
- Android updates are discovered from published `android-vMAJOR.MINOR.PATCH` releases, independently of the Windows latest-release pointer. The updater validates package identity, release tag, version code and APK SHA-256, and caches checks to avoid repeated API calls.
- The release workflow derives metadata from the built APK, advances versionCode beyond the last published Android APK, and compares the new signing certificate with the existing installed-app certificate before publishing.

Still required before Phase 2 can be called complete:

- Finish the audit of dormant grant-based direct/adaptive download paths; the current native torrent flow is device-local and does not require a separate server.
- Confirm the configured release keystore secret matches the established Android signing certificate. The workflow deliberately fails rather than publish an APK that cannot update an existing installation.
- Complete the final API 28/API 36 and 16 KB packaging checks, then obtain a real ARM64 phone test of title selection, torrent progress, process recovery and Offline playback.
- Produce and verify the final signed APK and its Android-only update manifest.

Do not merge this PR until both phases and the required device checks are complete.

## Download architecture

- Torrent discovery runs in the Android app through the pinned TorrentSearch provider adapters. Anime discovery includes anime-focused providers such as Nyaa.
- Torrent transfer runs on-device through `libtorrent4j`; it does not require an Oracle, AWS or other separate VPS.
- Android 14+ uses a user-initiated data-transfer JobService where supported. Older Android versions use the foreground-service path.
- App-managed download data stays in app-private storage. Export uses Android's Storage Access Framework; broad all-files storage access is not required.
- The active title-page torrent path is device-local and does not call a server-side download authorization endpoint. The older grant-based direct/adaptive helpers still target `/api/download-authorization`, which is not present in the current Cloudflare Pages Functions; keep those helpers dormant until a real authorization contract is implemented. This does not affect native libtorrent discovery or transfer.
- Download only media you are authorized to access.

## Build requirements

- Node.js 22 and npm
- JDK 21
- Gradle 9.5.0
- Android SDK platform 36 and Build Tools 36.0.0
- Android NDK 29.0.14206865

From the repository root:

```bash
npm ci
gradle -p android-native --no-daemon :app:assembleDebug
```

The debug APK uses the separate `com.vividcinema.app.dev` application ID so it can be installed beside the existing Vivid app during testing.

## Configuration and secrets

Firebase options are supplied through ignored local Gradle properties or GitHub Actions secrets. Do not commit `google-services.json`, signing keys, keystore passwords, service-account credentials or API secrets.

The native production release workflow uses private signing secrets and verifies the generated APK against the established installed-app signing certificate before publishing. Required GitHub Actions secrets are `VIVID_RELEASE_KEYSTORE_BASE64`, `VIVID_RELEASE_STORE_PASSWORD`, `VIVID_RELEASE_KEY_ALIAS`, `VIVID_RELEASE_KEY_PASSWORD`, and `VIVID_GOOGLE_SERVICES_JSON`. The former workflow that signed a release APK with a publicly downloadable debug keystore has been removed. The older root Capacitor APK workflows remain disabled and are not the production release path for this native app.

## Verification

The single PR's Android CI validates:

- Kotlin compilation and unit tests
- title-page-to-native-picker bridge contract, including anime metadata
- Android instrumentation on API 28 and API 36
- local web-seed transfer behavior
- 16 KB ZIP alignment and 64-bit ELF LOAD/GNU_RELRO alignment
- current-main Cloudflare endpoint syntax and tests

The PR also produces a separate debug test APK artifact only after the emulator test jobs pass. A real ARM64 device test and, if the crash persists, the shared in-app crash report are still required to establish the original device crash's root cause.
