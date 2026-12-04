# Android app updates

The Android app checks this public HTTPS release manifest when it starts:

`https://github.com/sensorylog/vivid-cinema/releases/latest/download/android-update.json`

If the manifest is absent, malformed, older than the installed app, or points outside the Vivid Cinema GitHub release-download path, the app stays quiet.

## Release assets

Publish both files on the same GitHub Release:

- `Vivid-Cinema-Android.apk`
- `android-update.json`

The JSON file must contain:

```json
{
  "versionCode": 2,
  "versionName": "0.2.0",
  "apkUrl": "https://github.com/sensorylog/vivid-cinema/releases/download/android-v0.2.0/Vivid-Cinema-Android.apk",
  "sha256": "REPLACE_WITH_THE_64_CHARACTER_LOWERCASE_SHA256_OF_THE_APK"
}
```

Increase `versionCode` for every release. The APK URL must be an HTTPS asset URL under this repository's GitHub Releases. Generate the SHA-256 from the final signed APK, not an unsigned or debug APK.

## Installation and signing requirements

The app downloads the APK only after the user taps **Update**, verifies its SHA-256, and opens Android's package installer. Android asks the user to approve installation; the app never silently installs updates.

Every update must be signed with the exact same app-signing certificate as the installed version. Android itself rejects an APK signed with a different key. Keep the private release keystore and passwords outside the repository and CI logs. The Gradle release build reads the signing values from secure Gradle properties or environment variables: `VIVID_RELEASE_STORE_FILE`, `VIVID_RELEASE_STORE_PASSWORD`, `VIVID_RELEASE_KEY_ALIAS`, and `VIVID_RELEASE_KEY_PASSWORD`. Supply the same keystore for every future release; never commit it. The first production release still requires that stable key to be provisioned securely before it can be published.

This updater is for direct APK distribution. If Vivid Cinema later moves to Google Play distribution, replace this sideload update route with Google Play In-App Updates and remove the `REQUEST_INSTALL_PACKAGES` permission to comply with Play distribution policy.
