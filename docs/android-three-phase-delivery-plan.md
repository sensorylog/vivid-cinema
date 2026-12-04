# Vivid Cinema Android — three-phase delivery contract

**Working branch:** `rebuild/android-native-v1`  
**Product decision:** the Android app must present the existing Vivid Cinema website experience. It must not ship a second, independently designed cinema interface.  
**Delivery rule:** exactly three delivery phases; no final APK is called complete and no final PR is opened until all three phases pass their acceptance gates.

## Non-negotiable product boundaries

- Keep the existing native Android welcome screen as the app's entry point.
- Keep and finish the native Android download/offline system as the Android-specific feature set.
- Use the existing Vivid Cinema website as the source of truth for the cinema experience: branding, colours, layout, navigation, catalogue, discovery, title pages, search, account flows, Firebase identity, profiles, PINs, Kids controls, subscription and entitlement rules, and watch experience.
- Do not replace the website with the current Compose cinema screens. Retire or bypass those screens only after their useful download/profile integration has been safely migrated.
- Reuse the existing Vivid Firebase project and user identities. Do not create a parallel account database or weaken Cloudflare/Firebase authorization.
- Do not infer download permission from a playable embed, resolver URL, or public torrent search result. Download sources must be explicitly authorized by Vivid/provider records and checked server-side.
- The Windows Electron/WebTorrent implementation is a behavioural reference for queueing, progress, pause/resume, recovery, profile isolation and offline playback. It is not a runtime to embed in Android. Android uses native engines appropriate to Android.
- The download experience should feel Netflix-inspired: title-first download actions, quality choice, season/episode selection, a clear Downloads area and offline playback. This describes the user experience, not a second catalogue or account system.
- Preserve the website's two existing player paths. Do not silently replace either player with a new player.

## Phase 1 — Finish and prove the Android download system

**Goal:** the welcome screen and every Android-specific download capability work reliably before the website experience is integrated.

### Work
1. Audit Windows download behaviour and map each relevant capability to the native Android implementation.
2. Complete and harden the Android direct HTTPS, libtorrent4j torrent, and Media3 HLS/DASH VOD paths.
3. Complete movie, TV-season and episode selection, quality selection, queueing, progress, pause, resume, cancel, retry, remove, and clear error states.
4. Verify profile-scoped storage and metadata, Android Keystore encryption, short-lived provider grants, host/redirect validation, source-version checks and entitlement/Kids restrictions.
5. Complete background execution, Android 14+ user-initiated transfer handling, Android 15 service timeout handling, process-death/reboot recovery, low-storage handling, network changes and notification controls.
6. Complete offline library playback, playback-position persistence, selected-file handling for season packs, and SAF export where supported.
7. Keep a clean separation between test fixtures and production provider records. Use lawful, controlled fixtures for engine tests. Do not invent or scrape commercial release authorizations.

### Acceptance — Phase 1 implementation gates

- Native movie, season and episode download entry points, quality selection, queue management, progress, pause/resume and offline-library flows are implemented in the Android code.
- The server authorization contract validates canonical movie/TV/season/episode identities, profile ownership and restrictions, grant expiry/source changes, supported source types, magnet hashes/trackers and HTTPS host policies.
- The latest Android CI run passes native source compilation and unit tests, and separately compiles the instrumentation-test sources. The verified run is commit `737c0bff38d963b25cfda84a157ba27b4ddb1797`.
- The Cloudflare authorization build and endpoint tests passed in the preceding validation run after the authorization changes. The latest Android-only run skipped that job by design; no Cloudflare source changed in its final UI-only commit.
- Instrumentation fixture sources are retained and compile. Actual transfer execution, seeded payload verification, HLS/DASH cache playback, process-death/reboot recovery, profile isolation on-device, SAF permissions, storage exhaustion, notification restrictions and physical-device checks are explicitly Phase 3 validation work.
- The native welcome screen remains intact. APK assembly, installation and emulator/device execution remain paused until Phase 3, as agreed.
- The app fails closed when no valid provider record exists. Real provider records and release configuration are an external activation requirement; the client must not invent release choices.

**Phase 1 exit:** the implementation and automated code gates above are complete, with no known compile or unit-test failures. Device-only execution and final production activation checks remain visible Phase 3 gates; they are not to be hidden or represented as already tested.
## Phase 2 — Make Android the real Vivid Cinema experience

**Goal:** after the native welcome screen, users see the same Vivid Cinema website experience, not a replacement native cinema app.

### Work
1. Replace the Compose cinema shell as the user-facing destination with a hardened Android WebView loading the canonical Vivid Cinema site.
2. Preserve the website's existing design system, colours, branding, responsive layouts, page routing and navigation. Do not recreate these screens in Kotlin.
3. Preserve the website's existing sign-in, create-account, password reset, email verification, Firebase UID, profiles, profile PINs, Kids controls, account, library, Premium and entitlement flows.
4. Preserve catalogue, Home, Browse/Discover, For You, Search, title/person pages, Newsroom and other existing website sections.
5. Preserve the two existing website playback paths and test their behaviour inside Android WebView. Where an external player or OAuth provider prohibits embedded WebView use, use a safe external browser/custom-tab or native handoff without changing the user's Vivid account or the website's core flow.
6. Connect the native download manager to website title/episode actions through a small, origin-restricted, typed JavaScript bridge. The bridge may expose only the operations needed for listing releases, requesting an authorized download, observing job state, opening the native download manager and playing completed offline files.
7. Integrate the native Downloads experience with the website's existing download entry points so users do not feel they have entered a different product.
8. Retain the native welcome screen. Guest entry must continue to work as the website currently allows; sign-in must use the existing Vivid identity and profile-session rules.
9. Harden WebView navigation, file access, mixed content, SSL errors, external intents, bridge origin checks and lifecycle handling. Never expose arbitrary Android methods to untrusted web content.

### Acceptance — Phase 2 integration implementation

- The native welcome screen remains the entry point. Sign-in, account creation and guest entry now open the canonical Vivid Cinema website in Android WebView; the old Compose cinema shell is no longer the post-welcome destination.
- The actual website remains the source of truth for its design, navigation, catalogue, search, account flows, Firebase identity, profiles, PINs, Kids controls, library, Premium and playback. No parallel account or duplicated cinema UI is introduced.
- Google sign-in uses Android Credential Manager to hand the Google identity token to the website Firebase SDK, preserving the existing Vivid account. Email/password, verification and reset remain the website's own flows.
- The native bridge is restricted to the canonical HTTPS origin and main frame. It accepts only the defined session, download, Downloads and external-link messages; it uses the website's active Firebase ID token and profile claim, and fails closed when that session is absent or expired.
- Movie, full-series, season and episode download actions are integrated into website title pages. The website offers the available approved qualities, then hands the selected release to the existing native download manager.
- The website's Downloads entry opens the native Downloads library, including progress controls and native offline playback. Profile photo and support-form file selection are supported inside WebView.
- WebView file/content access is disabled, mixed content is blocked, SSL errors are rejected, Safe Browsing is enabled, and external links are handed to the device browser. Full-screen website video is supported and exits correctly with Android Back.
- Latest Android CI passes native source compilation and unit tests on commit `44c8d36aab65edfa45e4397958326b0ba748da85`. APK packaging remains paused.
- Device-level confirmation of account/profile flows, Google handoff, both website player paths, file uploads, download handoff, rotation, background/foreground, offline playback and physical-device behaviour is carried into Phase 3. These checks have not been represented as already run.

**Phase 2 exit:** the website experience and native download integration are implemented. Phase 2 is ready to hand over to Phase 3 for device validation and final build.
## Phase 3 — Full integration, device QA and final APK

**Goal:** prove the complete hybrid app as one Vivid Cinema product and produce the final validated Android build.

### Work
1. Run regression tests across the welcome screen, website experience, identity, profiles, both player paths, native downloads and offline playback.
2. Test on physical ARM64 Android hardware, including a lower-memory device; emulator tests alone are insufficient.
3. Verify supported Android versions, navigation/rotation, app lifecycle, battery/network constraints, storage permissions, notifications, accessibility, startup and memory use.
4. Verify Firebase Android registration, Google OAuth handoff, native App Check/Play Integrity, Cloudflare endpoints and provider authorization in the intended release configuration.
5. Inspect release/minified APK configuration, permissions, exported components, WebView security, dependency/native ABI packaging and embedded resources. No service-account credentials, private keys or provider secrets may be in the APK.
6. Produce a reproducible APK from a clean checkout, install it, and record the exact commit, artifact checksum, device/OS test results and known limitations.
7. Add a lightweight Android update check against a versioned HTTPS release manifest. When a newer compatible build is published, show a clear in-app prompt; tapping Update downloads the APK, verifies its SHA-256, and hands installation to Android's package installer for the user's approval. Never attempt a silent install.
8. Configure reproducible release signing and publish the manifest plus APK as one versioned release. Updates must be signed with the same app-signing certificate as the installed build; reject malformed manifests, unsupported versions, untrusted download hosts and checksum mismatches.
9. Update the Android build and handoff documentation. Keep deployment/merge under the user's existing Cloudflare preference; do not trigger a website deployment as part of Android-only work.

### Acceptance — all required
- All Phase 1 and Phase 2 gates remain green on the final commit.
- Physical-device install, launch, sign-in, browsing, playback, download, offline playback and recovery pass.
- Security, permissions, accessibility and performance checks pass with no release-blocking issue.
- The final APK is reproducible, installable and linked to the exact tested commit.
- The update prompt detects a newer release, validates its metadata and checksum, downloads the matching APK, and opens Android's installer with the required user consent.
- The installed and update APKs use the same verified signing certificate; the release manifest and APK are published together and the update path is tested end-to-end.
- Any external provider/console requirement is explicitly configured and verified, not silently assumed.
- Only after all gates pass is the single final PR prepared for review. Do not merge it or deploy the website without the user's instruction.

## Current baseline and known gaps

The branch contains the native welcome screen, Firebase/profile foundations, direct-file transfer, libtorrent4j torrent transfer, Media3 adaptive-download foundations, provider-grant authorization and the native Downloads/offline player. MainActivity now routes from the native welcome screen into the canonical Vivid Cinema website through a hardened WebView; the former Compose cinema shell remains only as unused legacy code. Website title/episode download actions are connected to the native manager through the origin-restricted bridge. Existing audit documents still leave real seeded payload transfer, direct/adaptive fixture transfer, process-death/reboot/device validation, SAF and physical ARM64 testing open. The provider contract is implemented, but no licensed commercial movie/TV provider catalogue is populated. Gradle release signing and a tag-triggered GitHub release workflow are now configured. A new permanent Vivid Cinema signing keystore has been generated and verified; it is not committed to the repository. The four signing values must still be added as GitHub Actions repository secrets, and the Firebase Android configuration secret must be present, before the signed release workflow can run. Physical-device validation remains outstanding.

The Windows desktop app uses Electron/WebTorrent and a Chromium-based offline player. Its user-visible download behaviours are the parity reference; its Node/Electron runtime is not portable to Android. Android must prove its own native implementation with lawful fixtures and real device tests.

## Execution tracking

- [x] Phase 1 — Android download implementation and automated code gates complete; device validation carried into Phase 3
- [x] Phase 2 — Website experience integrated; native welcome/downloads retained; device validation carried into Phase 3
- [ ] Phase 3 — Full device QA, signed update flow and final APK validated (in progress)

No phase is complete based on code presence or a successful debug build alone. Record test commands, CI runs, device details and results before checking a phase off.
