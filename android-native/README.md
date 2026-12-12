# Vivid Cinema — Native Android

This is the permanent native Android project for Vivid Cinema. It is a standalone Kotlin + Jetpack Compose application. It does not use Capacitor, a WebView shell, or bundled website pages.

## Phase plan

- **Phase 1 — Foundation:** native project/build configuration, Android 16 compatibility baseline, Compose entry point, five-destination navigation foundation, visual tokens, and shared network transport.
- **Phase 2 — Product experience:** implement the existing Vivid Cinema product as native screens and connect each feature to its existing service contracts.
- **Phase 3 — Release completion:** close feature gaps, optimize, add automated checks, and complete source-level acceptance. Physical Android 16 acceptance is performed by the product owner on their phone after a separately authorized APK build; an emulator is not required. APK packaging and release signing remain a separate, explicitly authorized step.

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

During Phase 3, use the JVM unit-test task only; do not run APK assembly or packaging tasks. The debug variant uses the registered Firebase development application ID `com.vividcinema.app.dev`; the release variant uses the existing production ID `com.vividcinema.app`. The release variant reserves the established `com.vividcinema.app` identity.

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
- Firebase email/password and Google Credential Manager sign-in use the existing `vivid-cinema` project. Debug and release variants map to their registered Firebase Android application IDs. Google sign-in requires the corresponding Android signing-certificate SHA-1/SHA-256 fingerprints and Google provider to be enabled in Firebase Authentication.
- Household profile selection uses the existing Firebase custom-token and Cloudflare profile-PIN APIs. Profile PINs are PBKDF2-derived on-device; stale server sessions must be validated before treating a profile as active. Kids Mode remains unavailable while the existing product switch is paused.
- Watch Rooms uses the existing Cloudflare Turnstile → Firebase App Check exchange and Watch Rooms API. Native flows include room creation, invitation redemption, dashboard, lobby, member presence, catalogue-backed queue search, screening start, chat, and native LiveKit voice controls. Synchronized playback supports the website's verified BingeAPI Player 1 and CineSRC Player 2 protocols, with shared server-side player selection, server revisions, clock-offset correction, and provider-origin validation. Native LiveKit voice uses the existing authenticated voice-token API. Physical device acceptance is intentionally deferred to the product owner's phone test after the separately authorized APK build.
- Provider playback supports the WebChromeClient full-screen custom-view lifecycle. The main app shell remains native Compose.
- African Stories is intentionally a closed, **In Development** destination, matching the current website gate. Do not add an African catalogue, discovery UI, submissions, or playback until the website opens that destination.
- Vivid Live mirrors the current website guide state. The repository's live-channel feed is empty, so the native app must show an honest empty state and never invent channels or stream URLs.
- Watch Rooms features follow the existing website/backend contracts. Do not simulate synchronized playback or voice locally; controls connect to the authoritative playback and LiveKit APIs. Device-specific acceptance is deferred to the product owner's physical phone test.
- Saved favourites sync to Firestore at `users/{uid}/profiles/{profileId}/favorites`, using the existing profile-session security rules. The local store remains an account/profile-scoped cache; a first-time empty cloud library is seeded from local saves. Guest data is never exposed to a different signed-in account.
- Do not introduce a download engine in this phase.


## Phase 3 engineering sign-off

**Status: COMPLETE — source and automated-check scope.**

- Native catalogue, account/profile, library, news, Watch Rooms, Live destination, and African Stories development gate are implemented against the current website/backend behavior.
- Watch Rooms synchronized playback includes the website-supported Player 1 · BingeAPI and Player 2 · CineSRC options, with shared selection persisted through the existing Watch Rooms API.
- Player 1/Player 2 playback URL routing and paused guest startup are covered by JVM unit tests.
- African Stories remains closed and labelled In Development, exactly as on the website. Vivid Live remains an honest empty-channel state while the website feed is empty.
- The Android Native Checks workflow validates Gradle configuration and runs JVM unit tests only. It does not assemble, sign, upload, or publish an APK.
- No download engine is included in Phase 3. It is intentionally reserved for the separate repository/source the product owner will provide after this sign-off.
- **Deferred acceptance:** the product owner will install and physically test the separately authorized APK on their phone. No Android emulator is required. Any device-only issues found in that test are handled as post-build fixes before release distribution.

This sign-off closes Phase 3 engineering work; it does not claim that a physical device test or release APK has already occurred.
