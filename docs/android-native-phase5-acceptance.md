# Phase 5 — integration, security, performance and acceptance

**Status:** Started after the Phase 4 implementation review. Not accepted or complete.  
**Branch:** `rebuild/android-native-v1`  
**Delivery:** Keep all five phases in the one final PR. No PR is opened by this phase handoff.

## Scope

Phase 5 is the final integration and operational gate, not a substitute for missing Phase 4 functionality.

## Required acceptance gates

### Build and artifact
- [ ] Android unit tests pass on the branch.
- [ ] Development/debug APK assembles and is uploaded by CI.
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
- [ ] Authorized-source backend contract is connected; no source is inferred from an iframe.
- [ ] Direct transfer tests cover HTTP 200, valid/invalid 206 resume, redirects, expiry, SHA-256 mismatch, cancellation and retry.
- [ ] Queue recovery is verified after process death and device reboot.
- [ ] Private storage and SAF destination are tested, including revoked permissions and low storage.
- [ ] Media3 offline HLS/DASH is implemented and verified where an authorized provider contract supports it.
- [ ] Completed assets play offline after force-stop and reboot.
- [ ] Android torrent remains deferred unless a lawful seeded prototype passes the previously documented gate.

### Security and performance
- [ ] No service-account credentials, private API keys or long-lived provider secrets are embedded in the APK.
- [ ] Exported components, intent filters, cleartext traffic, file/content URI grants and WebView settings are reviewed.
- [ ] Authenticated API calls use Firebase ID token and native App Check; a spoofable Origin or custom header is not treated as identity.
- [ ] R8/minified build is inspected for configuration and runtime regressions (without creating a production signing/release workflow).
- [ ] Startup, navigation, catalogue scrolling and memory usage are profiled on a low-memory device.
- [ ] Accessibility, permission-denied, offline, loading, empty and error states are checked.

## Current known blockers / limits

- The current CI run for commit `980bc24401fda727a4e5cb5332dcc90f0e4035ca` failed in Kotlin compilation in `NativeDownloadRepository.kt`. The three SQLite bind arrays were made explicitly typed in commit `8ac17d49ebb6cd1b8d441246f63231a0cb898be4`; the new CI run must finish before build acceptance.
- No authorized movie/TV provider download-source endpoint has been identified. Existing third-party embed URLs are streaming-only and are not valid offline sources.
- Media3 offline HLS/DASH downloads are not yet implemented.
- Physical-device, process-death, reboot, low-storage and real provider compatibility testing cannot be truthfully marked complete from CI alone.
- External Firebase/Google OAuth/App Check/Cloudflare/Paystack configuration is still required for full production-compatible account and Premium verification; no secrets are to be committed.

## Completion rule

Phase 5 closes only after the automated and device-level gates above have evidence. Do not create the single final PR or call the Android rebuild complete while a required gate is still open. Production signing and public release remain out of scope.
