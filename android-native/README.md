# Vivid Cinema — native Android

This is the new source-managed Kotlin/Jetpack Compose application. It is deliberately isolated from the legacy Capacitor-generated `android/` directory and does not modify the website or Windows application.

## Requirements

- JDK 21
- Android SDK Platform 36
- Android Gradle Plugin 9.3.1
- Gradle 9.5.0

## Build a development APK

From the repository root, with Gradle 9.5.0 installed:

```sh
gradle -p android-native --no-daemon :app:assembleDebug
```

The debug build uses the separate application ID `com.vividcinema.app.dev`, so it can be installed alongside the existing Capacitor app. It is debug-signed by the Android Gradle Plugin and is not a production release.

APK output:

```
android-native/app/build/outputs/apk/debug/app-debug.apk
```

The Android rebuild is under active implementation. Feature completion and remaining integration gates are tracked in the phase progress documents; a successful debug build is not treated as a finished release. Firebase and Cloudflare integrations are intentionally not stubbed or faked.


## Phase 1 toolchain verification

The CI workflow intentionally pins JDK 21, Android SDK 36, and Gradle 9.5.0. The version catalog currently pins AGP 9.3.1 and Kotlin Gradle Plugin 2.4.21. Kotlin's published compatibility matrix lists Kotlin 2.4.20–2.4.21 as fully compatible with Gradle 7.6.3–9.7.0 and AGP 8.5.2–9.3.1; Android's AGP compatibility table lists Gradle 9.5.0 as the minimum for AGP 9.3. The CI build is the final integration check for this exact project configuration.

A Gradle Wrapper is not checked in yet. CI installs the pinned Gradle distribution with `gradle/actions/setup-gradle`; add a wrapper before treating local developer builds as fully reproducible.


## Phase 2 — native account foundation

The native app now has Firebase Authentication and App Check bootstrap code, email/password sign-in, account creation with email verification, password-reset email, and an explicit verified-account gate. It deliberately does **not** unlock catalogue/library access after account sign-in alone: the profile-session custom-token claims remain mandatory.

### Firebase Android configuration

Register a separate Android app in the existing Firebase project `vivid-cinema` using package name `com.vividcinema.app`. Do not create a second Firebase project. Add the native app's SHA-256 certificate fingerprints in Firebase Console and configure App Check.

Provide these values locally as Gradle properties in `~/.gradle/gradle.properties` or as CI environment secrets:

```properties
VIVID_FIREBASE_API_KEY=...
VIVID_FIREBASE_APP_ID=1:...:android:...
VIVID_FIREBASE_PROJECT_ID=vivid-cinema
```

The API key and app ID are Firebase client configuration, not service credentials. Never provide Firebase Admin service-account JSON, private signing keys, Cloudflare API tokens or R2 secrets to the Android build. The app intentionally builds without Firebase configuration and shows a setup-required screen; it does not use fake/demo authentication.

Debug builds initialize Firebase App Check with the Debug provider. Register the generated debug token in Firebase Console for development only. Release builds use Play Integrity. Never ship a debug token.

### Phase 2 remaining work

- Native profile summary, create/select, PIN challenge and PBKDF2 verifier; restore and validate profile sessions with the existing Cloudflare protocol.
- Cloudflare native-client authorization/App Check support without weakening browser Origin/Turnstile checks.
- Google sign-in using Android Credential Manager, linked to the same Firebase users.
- Vivid-branded verification email endpoint migration/parity; the current native slice uses Firebase's built-in verification email until the Cloudflare native route is ready.
- Live TMDB catalogue/search adapters and Vivid's existing title/entitlement policies.
- Profile-scoped watchlist, progress and account data repositories.
- UI and instrumentation tests on API 28+ devices, including failure and offline states.


## Phase 4 — downloads and offline playback

The native app has a direct-file download queue using WorkManager, an app-private SQLite job index, AES-GCM encrypted source credentials backed by Android Keystore, resumable HTTP Range transfers, optional SHA-256 verification, and a Storage Access Framework destination. The Downloads screen is intentionally Netflix-inspired: normal download labels, a progress bar, size, and pause/resume/retry/remove/play actions. It does not show seeds, peers, trackers, magnet links or torrent terminology to ordinary users.

The Android branch pins **libtorrent4j 2.1.0-39** (MIT) with ARM64, ARMv7 and x86_64 Android artifacts. The native session is connected to the download repository and profile-scoped Downloads library. It stages files in app-private storage, acquires torrent metadata, selects video files, skips non-video extras, applies sequential piece priority, records per-file progress, periodically saves fast-resume data and reattaches eligible jobs after process recreation. A foreground data-sync service owns active transfers, and completed selected files can be opened by the Media3 offline player. The UI does not expose seeds, peers, trackers or magnet links.

These are implemented code paths, not proof of end-to-end reliability. Clean CI on the latest commit, locally seeded transfer tests and physical ARM64 lifecycle tests are still required. Torrent staging currently remains app-private; SAF export for completed torrent files is not yet implemented. Media3 offline HLS/DASH is also not yet implemented.

The current Windows public-index search behaviour is deliberately not copied. The existing Vivid source policy requires a rights-cleared provider catalogue and server-issued offline authorization. No such movie/TV provider endpoint is configured yet, so the app must not pretend that a generic playable URL or public index result is downloadable. Third-party iframe URLs are never treated as download sources. The Windows download engine remains unchanged. See [the full download-engine audit and build plan](../docs/android-native-download-audit.md).
