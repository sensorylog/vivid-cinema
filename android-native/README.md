# Vivid Cinema — Native Android

This is the permanent native Android project for Vivid Cinema. It is a standalone Kotlin + Jetpack Compose application. It does not use Capacitor, a WebView shell, or bundled website pages.

## Phase plan

- **Phase 1 — Foundation:** native project/build configuration, Android 16 compatibility baseline, Compose entry point, five-destination navigation foundation, visual tokens, and shared network transport.
- **Phase 2 — Product experience:** implement the existing Vivid Cinema product as native screens and connect each feature to its existing service contracts.
- **Phase 3 — Release completion:** close feature gaps, optimize, test, validate on Android 16 devices/emulators, and produce the completed APK.

The movie/TV download engine is deliberately excluded from Phases 1–3. It will be integrated only after Phase 3 from the separate source repository supplied by the product owner.

## Technical baseline

- Kotlin and Jetpack Compose; native Android Activity and Navigation Compose.
- Android Gradle Plugin 9.5.0, Gradle 9.6.0, JDK 21 in CI.
- `compileSdk` 37, `targetSdk` 36 (Android 16), `minSdk` 26.
- Package identity reserved as `com.vividcinema.app`.
- Feature code will be separated by `core`, `data`, `domain`, and `feature` package boundaries.
- OkHttp is the shared HTTP transport. Feature-specific Retrofit interfaces and service adapters belong in Phase 2 after existing backend contracts are mapped.
- No WebView, Capacitor runtime, website asset bundle, download engine, or Windows code is part of this project.

## Local build

Install JDK 21, Android SDK Platform 37 and Build Tools, and Gradle 9.6.0. From the repository root:

```sh
gradle -p android-native wrapper --gradle-version 9.6.0
cd android-native
./gradlew :app:assembleDebug :app:testDebugUnitTest
```

The debug build uses the distinct application ID `com.vividcinema.app.native` so it can be installed alongside the existing app during native development. The release variant reserves the established `com.vividcinema.app` identity.

## Compatibility and release guardrails

- Android 16 is the target behavior baseline; target API is 36.
- `compileSdk` is intentionally newer than `targetSdk` so native code can compile against current platform APIs without raising the runtime target.
- The native release signing certificate must be compared with the existing direct APK signing certificate before any upgrade APK is distributed. Keep the historical signing key private; never commit a keystore or signing secret.
- Do not replace, disable, or modify the existing Capacitor build/release workflows during the native migration. The old Android app remains untouched until native acceptance is complete.
- Website/backend and Windows desktop files are outside this project scope.
- No APK is declared release-ready in Phase 1. Phase 3 owns final APK validation and delivery.

## CI

The `Android Native CI` workflow builds the debug variant and runs local unit tests on pushes to `android-native` and pull requests targeting `main`. It does not publish releases or alter existing Android distribution channels.
