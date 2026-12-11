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

Register a separate Android app in the existing Firebase project `vivid-cinema` using package name `com.vividcinema.app.dev` for the debug build. Do not create a second Firebase project. The production application ID is `com.vividcinema.app` and needs its own Firebase Android app registration before a production build. Add the native app's SHA-256 certificate fingerprints in Firebase Console and configure App Check.

Place the downloaded debug registration file at `android-native/app/google-services.json`. Gradle reads the matching `com.vividcinema.app.dev` client entry and automatically supplies the Firebase API key, app ID, project ID and Google web client ID to the debug build. The file is intentionally gitignored and must not be committed. For GitHub Actions, add the file's full JSON file contents as the repository Actions secret `VIVID_GOOGLE_SERVICES_JSON`; the workflow writes it into the ignored app configuration path during CI. Alternatively, provide the equivalent `VIVID_FIREBASE_API_KEY`, `VIVID_FIREBASE_APP_ID`, `VIVID_FIREBASE_PROJECT_ID` and `VIVID_GOOGLE_WEB_CLIENT_ID` values as CI environment secrets.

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


## Phase 4 — Android downloads and offline playback

The previous Android transfer implementation has been removed on the V2 cleanup branch pending replacement. The app currently keeps the native Media3 local/offline player and a temporary My Downloads notice; no transfer worker, torrent JNI engine, adaptive DownloadManager or Android background-transfer service is active. Existing files are not deleted by the cleanup.

The replacement must use a single Android-owned coordinator, server-issued offline authorization, persistent/recoverable jobs, Android 14+ user-initiated transfer jobs where appropriate, and the preserved in-app offline player. See [Phase 4 cleanup and acceptance gates](../docs/android-native-phase4-progress.md) and [Android download policy](../docs/android-native-download-source-policy.md).

## Vivid Android branding

The native app uses the shared Vivid Cinema mark for its adaptive launcher icon (`@mipmap/ic_launcher`) and Android 12+ system launch splash. Older supported Android versions use the matching dark branded window-background splash. The icon and splash artwork live in `app/src/main/res/drawable/vivid_logo.xml`; theme resources are in `values/styles.xml` and `values-v31/styles.xml`.

## Native Android implementation

The Android client uses a Kotlin/Jetpack Compose shell with a WebView-hosted Vivid website surface and native Android download handling. The APK build now generates the static website from the same Git commit and packages it at the Android assets root; `WebViewAssetLoader` serves those files on the Vivid HTTPS origin so website JavaScript, CSS, navigation and temporary-window fixes cannot silently come from an older production deployment. Missing paths such as `/api/*` still fall through to the live Cloudflare origin, so server-side Cloudflare Function changes require a separately verified preview/deployment before they are considered present at runtime. The playback engine and offline transfer work remain in their separately scoped implementation phases.

### Device and system UI behavior

- The activity draws edge-to-edge with transparent system bars.
- The Compose root applies `WindowInsets.safeContent` so content avoids status/navigation bars, display cutouts, gesture areas and unsafe rounded-corner regions.
- The activity is resizeable, leaves orientation to Android, and uses `adjustResize` for the on-screen keyboard.
- Content is constrained and centered on wide displays while remaining full-width on phones.
- Profile photo selection uses Android's Photo Picker; selected images are resized and compressed to WebP before upload.

### Native profile and catalogue behavior

- Guest access remains available without creating an account.
- Firebase email/password and Google authentication use the existing Vivid account system.
- Profile sessions, profile PINs, PIN recovery, profile photos, Kids ratings, blocked genres/titles, search/autoplay policy, favorites, watch-later and history use the existing Firebase/Cloudflare services.
- Anime browsing includes both series and films; playback authorization remains limited to anime.
- TV details load season and episode metadata from the catalogue API.

### Validation and APK policy

Pushes to `rebuild/android-native-v1` compile the native sources, run unit tests and compile instrumentation sources. They do not package or upload the development APK.

The manual workflow has a `build_apk` input that defaults to `false`. With it disabled, the workflow can validate Cloudflare API integration without creating an APK. Set it to `true` only for the final validation stage: the workflow runs the display-cutout instrumentation suite on notched and hole-punch emulator profiles, then assembles and uploads the development APK only after those tests pass.
