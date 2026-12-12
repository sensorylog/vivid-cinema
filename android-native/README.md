# Vivid Cinema — Android application

The Android app uses the **actual Vivid Cinema website as its product UI**. The website at the repository root is the single source of truth for pages, styling, navigation, catalogue behavior, account flows, playback screens, and content states.

The Android project is the platform wrapper and integration layer. It must not recreate the website as a second Compose interface or invent app-only pages.

## Architecture

- Android package: `com.vividcinema.app`.
- Android entry point: `app/src/main/java/com/vividcinema/app/MainActivity.kt`.
- The launcher opens the same `home.html` start destination as the website's PWA manifest.
- Gradle bundles the website source from the repository root into the app's assets. The bundle includes the website HTML pages, `scripts/`, `styles/`, `icons/`, fonts, images, `manifest.json`, `init.json`, and other static site resources.
- `android-native/**`, CI files, test sources, backend implementation folders, desktop sources, and development documentation are excluded from the website asset bundle.
- The WebView keeps the canonical `https://vivid-cinema.pages.dev` origin. Requests for matching website files are served from the bundled repository assets first; missing resources fall through to the live origin. This preserves same-origin Firebase Auth, Cloudflare Pages Functions, API calls, and website URL behavior while allowing the shipped UI to use the branch's bundled source.
- Third-party playback frames and remote API requests remain network-backed.
- JavaScript, DOM storage, cookies, hardware acceleration, media playback, and safe browsing are enabled. File URL access and mixed content are disabled. Microphone permission is requested only when a website feature asks for audio capture; other WebView permission resources are denied.
- Android system Back follows the WebView page history and exits the activity at the root.

## Product parity rules

- Do not redesign or independently recreate website pages in Jetpack Compose.
- Do not add content, catalogues, channels, navigation items, or destinations that are absent from the website.
- African Stories must remain **In Development** while that is the website's state.
- Vivid Live must reflect the website's actual channel-guide state; never invent channels or stream URLs.
- Preserve the website's Player 1, Player 2, anime, account, profile, library, and Watch Rooms behavior.
- Website download restrictions remain authoritative. Do not expose unavailable Android APK or media-download actions.
- Any Android-only capability must support the existing website experience rather than replace it.

## Build identity and Firebase

- Production application ID: `com.vividcinema.app`.
- Debug application ID: `com.vividcinema.app.dev`, mapped to the registered Firebase development Android app.
- Release application ID: `com.vividcinema.app`, mapped to the registered Firebase production Android app.
- Keep `google-services.json` out of source control. Never commit signing keys or credentials.

## Source checks

Use JDK 21, Android SDK Platform 36, and Gradle 9.6.0.

From the repository root:

```sh
gradle --no-daemon -p android-native help
gradle --no-daemon -p android-native :app:testDebugUnitTest
```

The `Android Native Checks` workflow runs Gradle configuration and JVM unit tests only. It does not assemble, sign, package, upload, or publish APKs.

**Do not build an APK unless the product owner explicitly says development is finished and authorizes it.** Physical device acceptance is deferred until the product owner is ready to test the already-created Firebase APK.

## Future feature work

The separate movie/TV download engine is not part of this website-to-Android migration. Integrate it only after the product owner supplies the separate source/report and authorizes that phase.
