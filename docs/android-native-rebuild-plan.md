# Vivid Cinema — Native Android rebuild

**Status:** Phase 1 — repository and architecture audit in progress  
**Delivery model:** One branch and one pull request for all five phases  
**Working branch:** `rebuild/android-native-v1`  
**Base:** `main` at `67770810a25ae8c268236846744ac8209425ac08`  
**Product objective:** One fully operational, installable native Android APK. Production signing and public release are explicitly out of scope.

## Locked project rules

1. Deliver all five phases through one final PR. Do not split the rebuild into phase PRs.
2. Build a genuinely native Android application. Do not wrap the website in a WebView or copy the Capacitor shell.
3. Reuse the existing Vivid Firebase project, user identities, Firestore data contracts and Cloudflare Pages/Workers services where those contracts are suitable for a native client.
4. Keep the Windows application and its existing download engine unchanged. Android receives its own native implementation.
5. Torrent support is **undecided** until the Windows workflow is fully mapped and a native Android prototype passes compatibility, recovery, background, battery and licensing checks.
6. Support both private app storage (default) and user-selected storage via Android's Storage Access Framework. Downloads must remain recoverable if a selected destination becomes unavailable.
7. Preserve the existing catalogue, account, Premium and playback behaviour where supported by the current backend. Do not invent backend capabilities.
8. No Watch Together / Watch Rooms feature in this rebuild.
9. No production signing, Play Store publishing or production release automation as a project deliverable. A development/debug APK is the final artifact.
10. No false download promises: an embed/player URL is not a download contract. Only a source that explicitly permits offline storage can power a download option.

## Phase 1 — verified repository baseline

### Existing Android implementation

- Current Android distribution is a Capacitor 8.5.3 WebView wrapper that bundles the website's static assets.
- The Capacitor project is generated during CI; Vivid-specific Java helpers live under `native/android/`.
- Existing native helpers are `VividUpdaterPlugin.java`, `VividNavigationPlugin.java` and `VividWebChromeClient.java`.
- The existing application ID is `com.vividcinema.app`. Do not change or reuse this identity for a new native build until update/migration implications are explicitly reviewed.
- Current web authentication uses Firebase JS SDK 12.19.0 and loads the public Firebase web configuration from `init.json`; Firebase project ID is `vivid-cinema`.
- The current app's protected web flow uses a custom Firebase App Check provider backed by Cloudflare Turnstile.
- `.github/workflows/android-debug-apk.yml` has its APK build job disabled with `if: false`. A separate direct-release workflow exists, but it is a release workflow, not the desired native-app development pipeline.
- Current push notifications use browser Web Push APIs; a native FCM client is not present.
- No source-managed, full native Kotlin/Gradle Android application is currently present.

### Windows download engine — verified

Files inspected:

- `desktop/download-engine.cjs`
- `desktop/preload.cjs`
- `desktop/main.cjs`
- `desktop/package.json`
- `scripts/downloads/desktop-offline.js`
- `scripts/my-downloads.js`
- `desktop/local-media.cjs`
- `desktop/media-protocol.cjs`
- `docs/windows-phase-1-baseline.md`
- `docs/windows-offline-player-audit.md`

Current Windows implementation:

- Electron main-process download engine; renderer talks to it through a constrained `contextBridge` preload API and IPC.
- WebTorrent 1.9.7 for torrent transfers and `torrent-search-api` 2.1.4 for public torrent discovery.
- Seven fallback tracker URLs.
- Per-profile storage paths; metadata is persisted in JSON under Electron userData using a temporary file plus rename.
- Media is stored under the user's Downloads/Vivid Cinema directory by default; user can select a folder.
- Jobs persist title/media identity, magnet, status, progress, bytes, selected files, local paths and playback positions.
- Resume reattaches WebTorrent to the saved torrent store; startup restoration maps interrupted active jobs to paused/verifying states.
- Non-video torrent payloads are deselected when video files are available, while all video files are retained (important for season packs).
- Download UI supports search/quality selection, TV season/episode selection, progress, pause/resume/cancel, completed-file playback and folder access.
- Local playback is served through a token-gated `vivid-media://` protocol with byte-range support; renderer does not receive arbitrary local filesystem access.
- Windows CI has a seeded-torrent integration test. It proves a local transfer/storage path with generated test payloads, not real movie rights, codec compatibility or Android operation.

**Preservation rule:** Do not modify Windows runtime code, dependencies, download records, media paths, packaging or release workflows as part of the Android rebuild unless a separately proven shared-contract requirement makes it unavoidable. Prefer a new isolated Android module and adapter contracts.

### Existing website download foundation — verified

`docs/downloads-integration-plan.md` records:

- A platform-neutral browser queue/state manager and IndexedDB metadata persistence.
- OPFS browser direct-file and HLS adapters with allowlist and explicit authorization gates.
- No verified authorized movie/TV offline-download provider configured.
- No general FlixQuest offline-download endpoint in the published API contract reviewed by the existing research.
- Existing movie/TV iframe providers are not assumed to authorize downloads.
- True browser byte-range resume and native Android storage adapters are not implemented in the website foundation.

The Android implementation must not treat the website queue or a playback resolver as proof that a source can be downloaded. It should define a native source contract that requires explicit offline permission, format, headers where permitted, expiry, content identity, and any required license/session lifecycle.

### Firebase and Cloudflare — verified facts and native integration gap

- Existing Firebase project: `vivid-cinema`.
- Existing web client config is public web-app configuration, not a service credential. Never embed Firebase service-account JSON, Cloudflare API tokens, R2 secrets or private keys in the APK.
- Cloudflare Worker code already verifies Firebase ID tokens and Firebase App Check tokens for protected routes.
- Current `/api/app-check` web exchange specifically verifies a Cloudflare Turnstile browser token and mints an App Check token for the existing **web app ID**. This endpoint is not automatically a valid native Android attestation flow.
- Native Android needs its own Firebase Android app registration and native App Check provider decision. Evaluate Play Integrity and any supported Cloudflare-mediated alternative without weakening the website's existing Turnstile checks.
- Audit each Worker route's Origin/CORS assumptions. Native HTTP clients do not behave like browser pages and must be authenticated by Firebase ID token / App Check and server-side authorization, not trusted because of a spoofable custom Origin header.
- Reuse existing user UIDs and Firestore data structures. Map profile selection, PIN-protected profiles, Kids restrictions, Premium entitlement, watchlist, history and playback progress before implementing native repositories.
- Reuse Cloudflare Pages/Workers endpoints where possible. Add or adjust a native-compatible API contract only when the current web contract is genuinely browser-specific.

## Proposed native project boundary

Create a source-managed Android project under `android-native/` rather than reusing the generated Capacitor `android/` output. This isolates the new application from the legacy wrapper and its CI scripts until the native build is ready. The existing website and Windows app remain separate, working targets.

Candidate stack (versions will be pinned together after the compatibility matrix is checked in Phase 1):

- Kotlin; Android Gradle Plugin; Gradle; version catalog.
- Jetpack Compose + Material 3; Navigation Compose.
- MVVM / repository boundaries; Kotlin Coroutines and StateFlow; Hilt.
- Firebase Android Auth, Firestore only where the existing schema requires it, Firebase App Check after attestation design, and Firebase Messaging.
- Retrofit + OkHttp for Cloudflare APIs; typed DTOs and explicit auth/App Check interceptors.
- Room for durable download jobs, library metadata, playback state and migrations; DataStore for preferences.
- AndroidX Media3 for native playback and supported offline HLS/DASH/progressive downloads.
- A separate direct-file transfer adapter for authorized HTTP(S) files, with range validation, retry/backoff, partial-file integrity, and atomic completion.
- WorkManager for deferrable/reconciliation tasks; Android's appropriate user-initiated transfer / foreground execution mechanism for long user-visible downloads. Do not assume an unlimited background service.
- Coil for artwork; R8, Baseline Profiles and Macrobenchmark for performance.

## Torrent decision gate

Do not commit to libtorrent4j or another torrent engine merely because it exists. Phase 1 must:

1. Map the Windows torrent-search and transfer contracts, metadata, magnet handling, file selection, tracker behaviour, state persistence, pause/resume, cancellation and profile isolation.
2. Review candidate Android library maintenance, license, ABI coverage, Android SDK compatibility, native memory/battery cost, DHT/tracker support and security posture.
3. Build a minimal isolated Android proof of concept with a locally seeded, lawful test torrent (no copyrighted catalog content).
4. Verify queue restore, process death/restart, pause/resume, multi-file selection, network loss, storage destination and background execution on representative devices.
5. Record a go/no-go decision with evidence. If no candidate meets the bar, keep Android direct and authorized Media3 downloads and explicitly defer torrent support rather than shipping a fragile engine.

## Five phases — one PR delivery

### Phase 1 — Repository audit and native foundation
- Complete the Windows download and playback contract inventory.
- Map Firebase Auth/App Check/Firestore and every Cloudflare API required by the app.
- Map TMDB/catalogue, anime, movie/TV providers, profile/PIN/Kids, Premium, watchlist/history, notifications and existing web routes.
- Decide app identity/package migration strategy without doing signing/release work.
- Complete Android library/toolchain compatibility research and torrent proof-of-concept gate.
- Establish the isolated native Gradle/Compose project, dependency catalog, module boundaries, lint/test setup and debug APK CI build.
- Write architecture decision records and feature/source support matrix.

**Exit gate:** The new native project builds in CI; the backend contract map and download-engine decisions are documented; no legacy runtime was modified.

### Phase 2 — Native Vivid experience and account integration
- Native app shell, design system, navigation and adaptive layouts.
- Firebase sign-in/sign-up, password reset, session persistence and existing UID continuity.
- Existing profiles, profile switching, PIN verification, Kids restrictions and Premium entitlements.
- Real catalogue, search, title details, TV seasons/episodes, anime, library/watchlist and playback history as supported by verified APIs.
- Loading, offline, empty, error and retry states; accessibility and low-memory handling.

**Exit gate:** A real existing Vivid account can authenticate and use the core app against production-compatible APIs without creating a duplicate identity system.

### Phase 3 — Playback and streaming
- Media3 playback for verified direct HLS/DASH/progressive sources.
- Provider adapters for the actual Vivid movie/TV/anime provider contracts.
- Preserve iframe-only providers only through a clearly isolated compatibility surface if necessary and safe; never pretend they are native Media3 sources.
- Subtitles, audio tracks, seeking, resume position, fullscreen/orientation, lifecycle and error recovery where supported.
- Content/territory/rights and provider capability checks; never bypass DRM or provider access controls.

**Exit gate:** Verified supported sources play on real Android devices, and unsupported providers fail clearly without hanging or corrupting playback state.

### Phase 4 — Android download and offline library
- Unified native download queue with Room-backed job state and deterministic job transitions.
- Direct-file adapter for explicitly authorized HTTP(S) download sources.
- Media3 DownloadManager for supported offline HLS/DASH/progressive sources and supported track selection.
- Torrent adapter only if Phase 1 gate passes.
- Private app storage by default plus user-selected folder support through Storage Access Framework.
- Safe pause/resume/retry/cancel, network constraints, integrity verification, expiry handling, low-storage recovery, notification progress, reboot/process recovery and cleanup.
- Offline library grouped by movies and TV episodes; local playback uses Media3 and durable content URIs, not external iframe URLs.
- Separate metadata from bytes; do not store secrets or expiring URLs in Room.

**Exit gate:** Authorized test assets complete, survive interruption/restart, are playable offline, and are correctly managed in both storage modes.

### Phase 5 — Integration, security, performance and operational acceptance
- End-to-end account/catalogue/playback/download integration.
- Native FCM notifications and permission handling.
- Firebase App Check / Cloudflare Worker authorization verification.
- Secure network config, no embedded secrets, strict exported-component and file-provider review.
- Automated unit, repository, API contract, instrumentation and emulator tests.
- Physical-device matrix covering low-memory hardware, Android versions, rotation, process death, network loss, low storage, background restrictions and offline playback.
- R8 release-mode build and performance profiling; crash-free startup and navigation.
- Produce and verify a development/debug APK and reproducible build instructions.

**Exit gate:** The final APK meets every operational acceptance criterion below. No production signing or publication is required.

## Final acceptance criteria

- Debug APK builds reproducibly in CI and installs on a physical Android device.
- Existing Firebase user can sign in; identity and account data match the website.
- Profiles, PIN/Kids restrictions and Premium state behave according to verified backend rules.
- Catalogue, search, movie/TV/anime details and supported navigation use real data.
- Verified supported playback sources play; unsupported sources have explicit safe fallbacks.
- Authorized download sources can be queued and managed; no false download options are displayed.
- Download queue survives process death and device restart where Android's APIs allow it.
- Pause/resume/retry/cancel, progress, storage-full and network-loss states work.
- Private storage and user-selected storage both work; revoked/unavailable folder access is recoverable.
- Completed supported downloads play offline without a streaming provider or network.
- Native notifications work with permission granted and degrade cleanly when denied.
- No service-account/private Cloudflare secrets are embedded in the APK.
- Existing Windows downloader and website workflows remain unchanged and their regression tests pass.
- No critical crash or data-loss defect remains in the agreed test matrix.

## Phase 1 open work

- Finish line-by-line review of the complete Windows engine and IPC handler contract.
- Finish route-by-route Cloudflare API auth/CORS/App Check matrix.
- Finish Firebase schema/feature inventory and native app registration/attestation decision.
- Validate Android library/toolchain versions and torrent candidate proof of concept.
- Create the native project and CI debug-build pipeline.
- Record exact tests executed and their results; never mark a gate complete from source inspection alone.
