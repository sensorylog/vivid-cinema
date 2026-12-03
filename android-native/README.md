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
