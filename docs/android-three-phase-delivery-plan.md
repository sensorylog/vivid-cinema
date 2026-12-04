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

### Acceptance — all required
- Unit and instrumentation tests cover direct HTTP 200, valid and invalid Range resume, redirects, expiry, hash mismatch, cancellation, retry and source changes.
- A lawful seeded torrent fixture completes a real payload transfer; selected video files are correct; pause/resume, process death, restore and reboot are exercised.
- A lawful HLS/DASH VOD fixture downloads its manifest and segments, resumes, and plays from cache with the network disabled.
- Downloads remain isolated by Vivid profile and are not visible to another profile.
- Completed downloads play offline after force-stop and reboot.
- SAF export, revoked permission, storage exhaustion, denied notification/transfer permission and network loss fail safely and recover correctly.
- The native welcome screen remains intact and routes into the app without exposing unfinished Compose cinema navigation.
- Latest Android CI passes native source compilation, unit tests and instrumentation-test source compilation. APK packaging and installation are deliberately deferred until Phase 3, per the no-build-before-all-phases decision.
- Instrumentation fixtures are committed for real seeded torrent payload transfer, storage/profile isolation and engine recovery. Their on-device execution, process-death/reboot checks, SAF permission checks and physical-device playback/download checks are recorded for Phase 3; do not assemble a test APK in Phase 1.
- Production download choices are enabled only when real, rights-cleared provider records and required backend configuration exist. If provider records are not supplied, record that as an external production activation gate rather than faking availability.

**Exit:** Phase 1 is signed off only with test evidence for each engine and lifecycle gate above.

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

### Acceptance — all required
- A screen-by-screen comparison confirms Android renders the actual website pages and styling, rather than the old Compose cinema screens.
- Existing web account sign-in and create-account work with existing Vivid test accounts; no duplicate Firebase user is created.
- Email verification, password reset, Google sign-in, profile selection, PIN challenge, profile switching, Kids restrictions, sign-out and session restoration are verified.
- Home, Browse, Search, title details, library, Premium and all required website destinations navigate correctly.
- Both existing player paths are tested on target Android devices; external-player restrictions have a documented, working fallback.
- Website title/episode actions reach the native authorized download engine; queue state and completion are reflected consistently in the app.
- Web content from an untrusted origin cannot invoke the native bridge or access local files.
- Back navigation, rotation, app background/foreground, offline entry, downloads and session persistence behave correctly.

**Exit:** Phase 2 is signed off only when the website remains the visible product and the native features are integrated without duplicating core Vivid flows.

## Phase 3 — Full integration, device QA and final APK

**Goal:** prove the complete hybrid app as one Vivid Cinema product and produce the final validated Android build.

### Work
1. Run regression tests across the welcome screen, website experience, identity, profiles, both player paths, native downloads and offline playback.
2. Test on physical ARM64 Android hardware, including a lower-memory device; emulator tests alone are insufficient.
3. Verify supported Android versions, navigation/rotation, app lifecycle, battery/network constraints, storage permissions, notifications, accessibility, startup and memory use.
4. Verify Firebase Android registration, Google OAuth handoff, native App Check/Play Integrity, Cloudflare endpoints and provider authorization in the intended release configuration.
5. Inspect release/minified APK configuration, permissions, exported components, WebView security, dependency/native ABI packaging and embedded resources. No service-account credentials, private keys or provider secrets may be in the APK.
6. Produce a reproducible APK from a clean checkout, install it, and record the exact commit, artifact checksum, device/OS test results and known limitations.
7. Update the Android build and handoff documentation. Keep deployment/merge under the user's existing Cloudflare preference; do not trigger a website deployment as part of Android-only work.

### Acceptance — all required
- All Phase 1 and Phase 2 gates remain green on the final commit.
- Physical-device install, launch, sign-in, browsing, playback, download, offline playback and recovery pass.
- Security, permissions, accessibility and performance checks pass with no release-blocking issue.
- The final APK is reproducible, installable and linked to the exact tested commit.
- Any external provider/console requirement is explicitly configured and verified, not silently assumed.
- Only after all gates pass is the single final PR prepared for review. Do not merge it or deploy the website without the user's instruction.

## Current baseline and known gaps

The branch already contains the native welcome screen, Firebase/profile foundations, direct-file transfer, libtorrent4j torrent transfer, Media3 adaptive-download foundations, provider-grant authorization, and a native Downloads UI. Existing audit documents explicitly leave real seeded payload transfer, direct/adaptive fixture transfer, process-death/reboot/device validation, SAF and physical ARM64 testing open. The provider contract is implemented, but no licensed commercial movie/TV provider catalogue is populated. The native Compose cinema shell is not the intended final user experience and must not remain the post-welcome destination.

The Windows desktop app uses Electron/WebTorrent and a Chromium-based offline player. Its user-visible download behaviours are the parity reference; its Node/Electron runtime is not portable to Android. Android must prove its own native implementation with lawful fixtures and real device tests.

## Execution tracking

- [ ] Phase 1 — Android download system proven
- [ ] Phase 2 — Website experience integrated; native welcome/downloads retained
- [ ] Phase 3 — Full device QA and final APK validated

No phase is complete based on code presence or a successful debug build alone. Record test commands, CI runs, device details and results before checking a phase off.
