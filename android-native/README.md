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

- Reconcile the native app with the latest `main` website assets and preserve all current Vivid features.
- Complete movie and TV episode download selection, Downloads progress, completed-file handling and Offline playback.
- Finish the premium Android experience and remove obsolete/conflicting download paths without removing working features.
- Reconcile the native authorization client with the Cloudflare API actually deployed by Vivid.
- Unify package identity, signing, version codes and update channels so the native APK safely replaces the old Android build.
- Produce and verify the final signed APK.

Do not merge this PR until both phases and the required device checks are complete.

## Download architecture

- Torrent discovery runs in the Android app through the pinned TorrentSearch provider adapters. Anime discovery includes anime-focused providers such as Nyaa.
- Torrent transfer runs on-device through `libtorrent4j`; it does not require an Oracle, AWS or other separate VPS.
- Android 14+ uses a user-initiated data-transfer JobService where supported. Older Android versions use the foreground-service path.
- App-managed download data stays in app-private storage. Export uses Android's Storage Access Framework; broad all-files storage access is not required.
- Direct-file and adaptive-stream downloads use the native authorization client. Its endpoint contract still needs reconciliation with the Cloudflare functions on current `main` in Phase 2.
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

The production release workflow uses private signing secrets. The former workflow that signed a release APK with a publicly downloadable debug keystore has been removed. The root Capacitor release workflow and native release version/signing identity still need to be unified in Phase 2; do not use the old Capacitor workflow as the production native APK release path.

## Verification

The single PR's Android CI validates:

- Kotlin compilation and unit tests
- title-page-to-native-picker bridge contract, including anime metadata
- Android instrumentation on API 28 and API 36
- local web-seed transfer behavior
- 16 KB ZIP alignment and 64-bit ELF LOAD/GNU_RELRO alignment
- current-main Cloudflare endpoint syntax and tests

The PR also produces a separate debug test APK artifact only after the emulator test jobs pass. A real ARM64 device test and, if the crash persists, the shared in-app crash report are still required to establish the original device crash's root cause.
