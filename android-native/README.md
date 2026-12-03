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

The current screen is a Phase 1 smoke-test shell, not the finished Vivid Cinema interface. Firebase and Cloudflare integrations are intentionally not stubbed or faked; they will be added after the native Firebase app registration, App Check/attestation contract and Worker route audit are verified.


## Phase 1 toolchain verification

The CI workflow intentionally pins JDK 21, Android SDK 36, and Gradle 9.5.0. The version catalog currently pins AGP 9.3.1 and Kotlin Gradle Plugin 2.4.21. Kotlin's published compatibility matrix lists Kotlin 2.4.20–2.4.21 as fully compatible with Gradle 7.6.3–9.7.0 and AGP 8.5.2–9.3.1; Android's AGP compatibility table lists Gradle 9.5.0 as the minimum for AGP 9.3. The CI build is the final integration check for this exact project configuration.

A Gradle Wrapper is not checked in yet. CI installs the pinned Gradle distribution with `gradle/actions/setup-gradle`; add a wrapper before treating local developer builds as fully reproducible.
