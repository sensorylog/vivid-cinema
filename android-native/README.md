# Vivid Cinema — Native Android

This is the permanent native Android project for Vivid Cinema. It is a standalone Kotlin + Jetpack Compose application. It does not use Capacitor, a WebView shell, or bundled website pages.

## Phase plan

- **Phase 1 — Foundation:** native project/build configuration, Android 16 compatibility baseline, Compose entry point, five-destination navigation foundation, visual tokens, and shared network transport.
- **Phase 2 — Product experience:** implement the existing Vivid Cinema product as native screens and connect each feature to its existing service contracts.
- **Phase 3 — Release completion:** close feature gaps, optimize, add automated checks, and validate on Android 16 devices/emulators. APK packaging and release signing are explicitly deferred until Phase 3 is complete and the product owner authorizes a separate build.

The movie/TV download engine is deliberately excluded from Phases 1–3. It will be integrated only after Phase 3 from the separate source repository supplied by the product owner.

## Technical baseline

- Kotlin and Jetpack Compose; native Android Activity and Navigation Compose.
- Android Gradle Plugin 9.5.0, Gradle 9.6.0, JDK 21 in CI.
- `compileSdk` 36, `targetSdk` 36 (Android 16), `minSdk` 26.
- Package identity reserved as `com.vividcinema.app`.
- Feature code will be separated by `core`, `data`, `domain`, and `feature` package boundaries.
- OkHttp is the shared HTTP transport. Feature-specific Retrofit interfaces and service adapters belong in Phase 2 after existing backend contracts are mapped.
- No WebView application shell, Capacitor runtime, website asset bundle, download engine, or Windows code is part of this project. A narrowly scoped Android WebView hosts third-party provider playback only; native app navigation and screens remain Jetpack Compose.

## Local build

Install JDK 21, Android SDK Platform 36 and Build Tools, and Gradle 9.6.0. From the repository root:

```sh
gradle -p android-native wrapper --gradle-version 9.6.0
cd android-native
./gradlew :app:testDebugUnitTest
```

During Phase 3, use the JVM unit-test task only; do not run APK assembly or packaging tasks. The debug variant reserves the distinct application ID `com.vividcinema.app.native` for later engineering installs. The release variant reserves the established `com.vividcinema.app` identity.

## Compatibility and release guardrails

- Android 16 is the target behavior baseline; target API is 36.
- `compileSdk` is intentionally newer than `targetSdk` so native code can compile against current platform APIs without raising the runtime target.
- The native release signing certificate must be compared with the existing direct APK signing certificate before any upgrade APK is distributed. Keep the historical signing key private; never commit a keystore or signing secret.
- Do not replace, disable, or modify the existing Capacitor build/release workflows during the native migration. The old Android app remains untouched until native acceptance is complete.
- Website/backend and Windows desktop files are outside this project scope.
- No APK is declared release-ready in Phase 1. Phase 3 owns final APK validation and delivery.

## CI

The `Android Native Checks` workflow validates Gradle configuration and runs JVM unit tests on pushes to `android-native` and pull requests targeting `main`. It does not invoke APK assembly, package, upload, or publish an APK. APK generation is intentionally disabled during Phase 3.


## Phase 3 development guardrail

- Do not run `assembleDebug`, `assembleRelease`, bundle, signing, or APK upload tasks during Phase 3.
- Keep CI to source/configuration checks and JVM unit tests that do not assemble or upload APKs.
- Provider URL construction lives in `core/playback/PlaybackUrlBuilder.kt` and is covered by JVM unit tests. Preserve the existing Player 1, Player 2 and dedicated anime routing contracts.
- Household profile selection uses the existing Firebase custom-token and Cloudflare profile-PIN APIs. Profile PINs are PBKDF2-derived on-device; stale server sessions must be validated before treating a profile as active. Kids Mode remains unavailable while the existing product switch is paused.
- Watch Rooms uses the existing Cloudflare Turnstile → Firebase App Check exchange and Watch Rooms API. Native flows include room creation, invitation redemption, dashboard, lobby, member presence, catalogue-backed queue search, screening start, chat, and native LiveKit voice controls. Synchronized playback currently uses the verified BingeAPI Player 1 protocol with server revisions and clock-offset correction; Player 2 CineSRC synchronization is not yet ported. Voice requires the existing LiveKit server credentials to be configured. Device-level acceptance remains outstanding.
- Provider playback supports the WebChromeClient full-screen custom-view lifecycle. The main app shell remains native Compose.
- African Stories is intentionally a closed, **In Development** destination, matching the current website gate. Do not add an African catalogue, discovery UI, submissions, or playback until the website opens that destination.
- Vivid Live mirrors the current website guide state. The repository's live-channel feed is empty, so the native app must show an honest empty state and never invent channels or stream URLs.
- Watch Rooms features must follow the existing website/backend contracts. Do not simulate synchronized playback or voice locally; only expose those controls when the native client is connected to the authoritative playback and LiveKit APIs and has passed device testing.
- Local saved libraries are isolated by Firebase account and profile ID; guest data is never exposed to a different signed-in account.
- Do not introduce a download engine in this phase.
