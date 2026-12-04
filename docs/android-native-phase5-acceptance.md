# Phase 5 — integration, security, performance and acceptance

**Status:** Integration and security hardening are implemented; final automated and device acceptance remains open. No production release or signing is in scope.  
**Branch:** `rebuild/android-native-v1`  
**Delivery:** Keep all five phases in the one final PR. No PR is opened by this phase handoff.

## Scope

Phase 5 is the final integration and operational gate, not a substitute for missing Phase 4 functionality.

## Required acceptance gates

### Build and artifact
- [ ] Android unit tests pass on the latest branch head (JUnit grant-model tests added; awaiting latest CI).
- [ ] Development/debug APK assembles and is uploaded by CI (earlier branch build and APK upload passed; latest head is awaiting CI).
- [ ] APK installs and launches on a physical Android device.
- [ ] Build instructions reproduce the same debug artifact from a clean checkout.

### Identity, account and backend
- [ ] Existing Firebase user signs in without creating a duplicate identity.
- [ ] App Check / Firebase token enforcement is verified against the deployed native app registration.
- [ ] Profile switching, PIN, Kids restrictions, Premium entitlement and account migration are verified with real test accounts.
- [ ] Cloudflare native endpoints reject missing, expired and invalid credentials.

### Playback
- [ ] Both website-compatible third-party embed players are tested on physical devices.
- [ ] Verified direct/HLS/DASH Media3 sources pass playback, lifecycle, rotation, subtitle and network-loss tests.
- [ ] Unsupported and DRM-protected sources fail safely without a false native-playback or offline claim.

### Downloads and offline library
- [x] Authorized-source backend contract is connected; no source is inferred from an iframe. Cloudflare verifies Firebase ID token + App Check, profile ownership, server-only provider records and short-lived profile-bound grants.
- [x] Provider release-quality listing and Android quality picker are connected to direct, torrent and adaptive download paths.
- [x] Torrent metadata/source/fast-resume state and direct-file source credentials are encrypted with Android Keystore AES-GCM.
- [x] Torrent individual video-file selection supports episode selection from season packs; direct downloads are profile-scoped with a SQLite migration.
- [x] Media3 offline HLS/DASH VOD runtime, persistent cache and cache-only offline playback are implemented; live/DRM streams requiring offline licences are rejected.
- [x] Android 14+ user-initiated torrent transfer scheduling and Android 15 service-timeout pause handling are implemented, with older Android foreground-service fallback.
- [ ] Direct transfer tests cover HTTP 200, valid/invalid 206 resume, redirects, expiry, SHA-256 mismatch, cancellation and retry.
- [ ] Actual seeded torrent transfer, pause/resume, process-death recovery and reboot are verified end-to-end.
- [ ] HLS/DASH VOD manifest/segment transfer, cache playback, pause/resume and recovery are verified with a lawful fixture.
- [ ] Private storage and SAF destination are tested on emulator/device, including revoked permissions and low storage.
- [ ] Completed assets play offline after force-stop and reboot.
- [ ] Physical ARM64 runtime and native JNI lifecycle are tested; CI ABI packaging alone is not sufficient.

### Security and performance
- [ ] No service-account credentials, private API keys or long-lived provider secrets are embedded in the APK.
- [ ] Exported components, intent filters, cleartext traffic, file/content URI grants and WebView settings are reviewed.
- [ ] Authenticated API calls use Firebase ID token and native App Check; a spoofable Origin or custom header is not treated as identity.
- [ ] R8/minified build is inspected for configuration and runtime regressions (without creating a production signing/release workflow).
- [ ] Startup, navigation, catalogue scrolling and memory usage are profiled on a low-memory device.
- [ ] Accessibility, permission-denied, offline, loading, empty and error states are checked.

## Current known blockers / limits

- Latest integrated branch CI is still running; the last completed emulator run failed before instrumentation because Linux hardware acceleration was disabled. The workflow now enables hardware acceleration and adds JUnit grant-expiry plus Android instrumentation coverage. Wait for the latest head to finish before claiming CI acceptance.
- Torrent release discovery is device-local and user-initiated; it does not wait for a Vivid account, profile, or server-side catalogue. It queries the configured search providers and reports provider/network failures separately from a genuine empty result. Physical-device checks must still verify real search availability and a seeded fixture transfer.
- No real seeded payload transfer or HLS/DASH VOD fixture transfer has yet been demonstrated. Instrumentation smoke/recovery tests are not substitutes for an actual payload transfer.
- No physical ARM64 device test has been run. The APK includes ARM64/ARMv7/x86_64 native artifacts; packaging is not runtime validation.
- Firebase Android registrations, Google OAuth client ID, App Check Play Integrity/debug registration, Cloudflare service-account secret, and Paystack config must be set in their respective consoles/secrets for live backend flows. No secrets are committed.
- Offline DRM licences and automatic next-episode ordering metadata remain provider-dependent and are not implemented.

## Completion rule

Phase 5 closes only after the automated and device-level gates above have evidence. Do not create the single final PR or call the Android rebuild complete while a required gate is still open. Production signing and public release remain out of scope.
