# Vivid Cinema — Native Android rebuild

**Status:** Phase 3 CI build passed; Phase 4 — Android downloads and offline library in progress  
**Delivery model:** One branch and one pull request for all five phases  
**Working branch:** `rebuild/android-native-v1`  
**Base:** `main` at `67770810a25ae8c268236846744ac8209425ac08`  
**Product objective:** One fully operational, installable native Android APK. Production signing and public release are explicitly out of scope.

## Locked project rules

1. Deliver all five phases through one final PR. Do not split the rebuild into phase PRs.
2. Build a genuinely native Android application. Do not wrap the website in a WebView or copy the Capacitor shell.
3. Reuse the existing Vivid Firebase project, user identities, Firestore data contracts and Cloudflare Pages/Workers services where those contracts are suitable for a native client.
4. Keep the Windows application and its existing download engine unchanged. Android receives its own native implementation.
5. Android must preserve the Windows movie/TV download capability, including torrent discovery and magnet downloads, using a native Android engine. Do not ship a downloads screen that can only accept hypothetical direct URLs. Validate the native engine with seeded test torrents, ABI checks, process recovery, background execution and battery tests. Keep direct-file and Media3 offline downloads as additional supported paths where providers explicitly authorize them.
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

**Research selection:** libtorrent4j 2.1.0-39 is the selected Android native-engine candidate. It is MIT-licensed, publishes Android ABI artifacts, supports Android API 28+, and documents file selection, sequential downloads, fast-resume, DHT/PEX, uTP and BitTorrent v2. This is a technology selection, not a claim of completed integration.

Before closing the engine gate:
1. Pin the core and exact ABI artifacts, inspect their packaged native libraries and retain required license notices/R8 rules.
2. Build an isolated Android proof of concept with a locally seeded, lawful public-domain/Creative-Commons test torrent.
3. Verify magnet metadata, file selection, multi-file video payloads, pause/resume, fast-resume persistence, process death/restart, network loss and storage staging.
4. Run JNI load/transfer tests on each packaged ABI and a physical ARM64 device; measure memory, battery and background behaviour.
5. Record the test evidence. Do not ship the engine as accepted until the native proof of concept passes.

Alternatives reviewed: LibreTorrent is a feature reference but GPL-3.0-or-later; SimpleTorrent is a useful Compose/JNI example but uses the same libtorrent engine; neither is a better independent engine candidate. Full details: `docs/android-native-download-audit.md`.

**Discovery remains a separate blocker:** do not port the Windows `torrent-search-api` public-index scraping. The existing Vivid download-source policy requires a rights-cleared provider catalogue and explicit offline authorization. Build a typed server-authorized release provider; the live catalogue endpoint must be supplied/configured before movie/TV release search can be enabled.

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

**Implementation status:** The native Android build and unit tests pass in CI. Both existing third-party embed player stacks are represented through separate WebViews; real-device provider compatibility testing remains part of final acceptance.
- Media3 playback for verified direct HLS/DASH/progressive sources.
- Provider adapters for the actual Vivid movie/TV/anime provider contracts.
- Preserve iframe-only providers only through a clearly isolated compatibility surface if necessary and safe; never pretend they are native Media3 sources.
- Subtitles, audio tracks, seeking, resume position, fullscreen/orientation, lifecycle and error recovery where supported.
- Content/territory/rights and provider capability checks; never bypass DRM or provider access controls.

**Exit gate:** Verified supported sources play on real Android devices, and unsupported providers fail clearly without hanging or corrupting playback state.

### Phase 4 — Android download and offline library

**Implementation status:** Authorized direct-file queue foundation, encrypted source storage, WorkManager foreground transfer, HTTP range resume, private/SAF storage and basic local Media3 playback are implemented. The torrent runtime, rights-cleared release discovery, Media3 HLS/DASH offline downloads, full offline player parity and device-level recovery tests remain open. See `docs/android-native-phase4-progress.md` and `docs/android-native-download-audit.md`.
- Unified native download queue with Room-backed job state and deterministic job transitions.
- Direct-file adapter for explicitly authorized HTTP(S) download sources.
- Media3 DownloadManager for supported offline HLS/DASH/progressive sources and supported track selection.
- Native torrent adapter is a required Android capability: rights-cleared provider release search, magnet resolution, video-file selection, multi-file/season-pack support, tracker/DHT discovery, queueing, pause/resume, fast-resume persistence, cancellation and per-profile isolation. Use libtorrent4j 2.1.0-39, then prove it with seeded integration tests and physical-device JNI tests before final acceptance.
- Do not reproduce the Windows public-index scraper. The authorized release provider is a separate server-side contract and must return a scoped offline-rights capability before a magnet can be started.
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
- Authorized movie and TV release results can be selected and downloaded; multi-file releases expose the same video-file selection semantics as Windows.
- Torrent jobs survive pause/resume and process death using verified native resume data.
- Explicitly authorized direct-file and Media3 offline sources can also be queued where available.
- Download queue survives process death and device restart where Android's APIs allow it.
- Pause/resume/retry/cancel, progress, storage-full and network-loss states work.
- Private storage and user-selected storage both work; revoked/unavailable folder access is recoverable.
- Completed movie files and TV episodes play inside Vivid offline without a streaming provider or network.
- Native notifications work with permission granted and degrade cleanly when denied.
- No service-account/private Cloudflare secrets are embedded in the APK.
- Existing Windows downloader and website workflows remain unchanged and their regression tests pass.
- No critical crash or data-loss defect remains in the agreed test matrix.


## Phase 1 — native integration contracts confirmed

### Identity, profiles and user data

- Firebase project identity is `vivid-cinema`; the website uses Firebase Authentication and Firestore.
- Account sign-in establishes the account UID. Profile selection is a separate security boundary, not just a local preference.
- Profile records live at `users/{uid}/profiles/{profileId}`. Personal data is profile-scoped, including favorites, watchLater, history, completed and progress.
- The website's profile PIN flow calls Cloudflare `/api/profile-pin`. The server validates PIN proofs, applies brute-force limits and creates a profile session. The server then mints a Firebase custom token with profile claims including `profileId`, `profileSessionId` and `isKids`.
- Native implementation must preserve this flow: account authentication, server-authorized profile selection, custom-token session, and server-side expiry/revocation checks. Never verify a profile PIN only on-device or trust a client-supplied profile ID.
- Firestore rules and existing client code scope personal documents under the selected profile. Do not create a second favorites/watchlist/history/progress database.

### Cloudflare route inventory confirmed so far

| Route | Existing purpose | Native work required |
|---|---|---|
| `/api/app-check` | Turnstile browser proof exchange into Firebase App Check token for the web app | Separate native app registration and attestation strategy; do not send fake Turnstile proofs |
| `/api/profiles` | Authenticated profile list/create | Verify token, App Check and Origin/CORS requirements for native calls |
| `/api/profiles/update` | Profile updates | Preserve validation and owner/profile scope |
| `/api/profiles/delete` | Profile deletion | Preserve authorization and deletion rules |
| `/api/profile-pin` | PIN verification/session token flow | Native client must use the existing server-issued Firebase custom-token session |
| `/api/anime-premium/membership` | Server-verified membership state | Reuse server-owned entitlement; never trust local Premium flags |
| `/api/anime-premium/playback` | Server-authorized playback session | Native provider adapter must respect session and provider capabilities |
| `/api/anime-premium/progress` | Anime progress service | Map to existing canonical profile progress data before any native writes |

This is a partial route inventory, not yet a claim that all APIs are native-ready. Some Cloudflare functions validate browser Origin and CORS. Native OkHttp calls need a deliberate server-side client policy; adding a fabricated Origin header is not an authentication mechanism. The next audit pass must inspect every required route and test the proposed native request contract against staging or controlled integration fixtures.

### Catalogue and playback

- The website's canonical metadata transport is `scripts/tmdb.js`, with shared normalisation in `scripts/media.js`.
- The current TMDB API key is present in the public website client configuration. It is not a service credential; any native app must assume client configuration can be extracted and must not embed private provider or backend credentials.
- Movie/TV providers have separate embed URL and event contracts. The streaming-provider audit explicitly does not prove current uptime, rights, availability or successful playback.
- The direct-stream player resolver is intentionally disabled until an authorized resolver and exact HTTPS host allowlist are configured.
- Native Media3 must only receive validated direct media manifests/files. Iframe-only provider pages cannot be passed to ExoPlayer as if they were HLS/DASH manifests.

## Phase 1 — verified toolchain baseline

The initial native project is isolated under `android-native/` so it cannot overwrite the generated Capacitor `android/` directory.

| Component | Pinned baseline | Reason |
|---|---:|---|
| Android Gradle Plugin | 9.3.1 | Stable 9.3 line with documented Gradle 9.5 requirement |
| Gradle | 9.5.0 | Matches AGP 9.3 minimum |
| Kotlin | 2.4.21 | Official Kotlin/AGP compatibility matrix includes AGP through 9.3.1 |
| Compose BOM | 2026.11.01 | Stable Compose BOM snapshot |
| Activity Compose | 1.13.0 | Stable AndroidX release |
| Lifecycle | 2.11.1 | Stable AndroidX release |
| Navigation Compose | 2.10.2 | Stable Navigation release |
| Media3 | 1.11.1 | Latest stable Media3 at audit time; 1.12 was still RC |
| Firebase BoM | 35.2.0 | Latest Firebase Android BoM in official release notes |
| Room | 2.8.5 | Stable Room release |

The debug build uses `com.vividcinema.app.dev` as its application ID so it can be installed alongside the existing Capacitor app during development. The intended long-term application identity remains a separate explicit decision before any production/update path. No signing key, release APK, or production distribution has been configured.

The initial project contains only the native Compose application shell, pinned version catalog, manifest, build instructions and a dedicated development APK CI workflow. It deliberately does not ship placeholder Firebase, playback, download or notification integrations.

Official version references:
- Kotlin releases and compatibility: https://kotlinlang.org/docs/releases.html and https://kotlinlang.org/docs/gradle-configure-project.html
- Android Gradle/Gradle compatibility: https://developer.android.com/build/releases/about-agp
- Compose BOM: https://developer.android.com/develop/ui/compose/bom
- AndroidX stable versions: https://developer.android.com/jetpack/androidx/versions
- Media3 releases: https://developer.android.com/jetpack/androidx/releases/media3
- Firebase Android releases: https://firebase.google.com/support/release-notes/android
- Room releases: https://developer.android.com/jetpack/androidx/releases/room

## Phase 1 open work — current checkpoint

- [x] Create the single long-lived working branch `rebuild/android-native-v1` from the audited `main` baseline.
- [x] Record the one-PR / five-phase delivery contract and final acceptance gates.
- [x] Audit the Windows torrent discovery and download engine at source level.
- [x] Record the current website download-source authorization blocker.
- [x] Create an isolated source-managed Kotlin/Compose project foundation.
- [x] Pin the initial Android toolchain and create a development-only APK CI workflow.
- [x] Record the first Firebase profile/session and Cloudflare route contracts.
- [ ] Confirm the first native CI run completes successfully and fix any build errors.
- [ ] Finish route-by-route Cloudflare Origin, Firebase ID token and App Check compatibility review.
- [ ] Complete the Firebase Android app registration and native App Check design.
- [ ] Complete the selected libtorrent4j 2.1.0-39 proof-of-concept on packaged ABIs and a physical ARM64 device.
- [ ] Complete the feature/source capability matrix and Phase 1 exit review.


## Phase 1 — Android torrent engine research and decision

The selected native engine candidate is **libtorrent4j 2.1.0-39**, not a direct attempt to run the Windows Node/WebTorrent package inside Android.

Evidence reviewed:

- The upstream `aldenml/libtorrent4j` project describes a SWIG Java interface to libtorrent and lists Android ABIs: `armeabi-v7a`, `arm64-v8a`, `x86` and `x86_64`.
- Its current tagged release discovered during this audit is `2.1.0-39`, published to Maven Central, under the MIT license.
- Its release notes state minimum Android API 28 and updates to libtorrent, Android NDK r29, OpenSSL 3.5.5 and Boost 1.90.0.
- The upstream project documents Android native builds and ABI-specific artifacts.
- LibreTorrent is a real Android client built on libtorrent4j and demonstrates file selection, pause/resume, moving files, sequential download and background/network controls. LibreTorrent itself is GPLv3+; do not copy its app code into Vivid without a separate license review.
- A recent small Android sample, SimpleTorrent, demonstrates libtorrent4j with Compose and WebTorrent peer support; treat it as a research reference, not a production dependency or proof of Vivid compatibility.

**Decision:** libtorrent4j 2.1.0-39 is selected for the native Android proof of concept. It supports the current minSdk 28 and publishes ABI-specific Android artifacts. It does not provide Vivid's torrent search/discovery service. The Windows `torrent-search-api` package is a Node.js dependency and cannot simply be imported into Kotlin; Android release discovery must be a separate, rights-cleared provider adapter or server-side API.

**Proof-of-concept gate remains OPEN.** Verify the exact artifacts/ABIs, WebTorrent tracker compatibility for authorized test magnets, multi-file selection, fast-resume durability, SAF staging/export, Android UIDT/foreground execution, battery/memory use on physical devices, 16 KB page-size compatibility where relevant, and distribution/licensing obligations before declaring the engine accepted.

**Discovery policy:** do not port the Windows public-index scraper. Existing Vivid policy requires an authorized provider catalogue and an explicit offline-rights capability. The current provider research found no configured universal TMDB movie/TV offline endpoint. Use lawful seeded fixtures until an authorized provider contract is available.

Research references:
- https://github.com/aldenml/libtorrent4j
- https://github.com/aldenml/libtorrent4j/releases
- https://central.sonatype.com/artifact/org.libtorrent4j/libtorrent4j
- https://github.com/jpcottin/SimpleTorrent
- https://f-droid.org/en/packages/org.proninyaroslav.libretorrent/


### Native App Check and API-origin finding

A route-by-route source check confirms an important distinction:

- The existing `/api/app-check` POST requires an explicitly allowed browser Origin and a Turnstile token whose hostname/action are verified. It mints an App Check token for the existing Firebase **web app ID**. It is not a native Android attestation endpoint.
- The existing profile API's `validateProfileOrigin` rejects a present, unapproved Origin but permits a missing Origin. Its authenticated operations independently verify the Firebase ID token server-side. This means a native HTTP client can call those routes without fabricating a browser Origin; browser OPTIONS/CORS handling remains browser-specific.
- Premium API routes likewise verify Firebase identity server-side and only apply Origin checks when a browser Origin is present.
- The native app should register an Android Firebase app and use Firebase Android App Check with Play Integrity (or another officially supported native provider if device coverage requires it). Cloudflare Workers should continue verifying the resulting Firebase App Check token where the route requires App Check. Do not weaken existing website Turnstile enforcement to make Android work.
- We still need a route-by-route inventory of which endpoints require Firebase App Check versus Firebase ID token alone, plus Firestore App Check enforcement status in Firebase Console. Do not assume every route has the same requirement.


### Email verification dependency discovered

The website's current sign-up/resend flow has one non-Cloudflare dependency:

- `scripts/auth.js` calls `https://vivid-cinema-api.vercel.app/api/send-verification`.
- `api/send-verification.js` uses Firebase Admin to verify the Firebase ID token, checks the canonical user record, enforces a one-minute per-UID rate limit in Firestore, generates a Firebase email-verification action link, and sends branded HTML/plain-text email through Resend.
- The Vercel endpoint requires an approved browser Origin in its CORS handler. A native OkHttp client does not have a browser Origin and cannot safely fake one.
- This is a real existing dependency; it must not be silently omitted or replaced by a fake in-app success message.

**Planned native-compatible resolution:** In Phase 2, migrate the authenticated verification-email endpoint to a Cloudflare Pages Function/Worker using the same Firebase project, Firebase ID-token validation, Firestore rate limit, Firebase verification action-link semantics and Resend delivery. Update the website to call that shared Cloudflare endpoint as well, so web and Android retain one account-verification workflow. The endpoint must accept originless native requests only when Firebase authentication and the chosen native App Check policy are valid; browser CORS remains restricted to the existing Vivid origins. Keep Resend and Firebase service credentials exclusively in Cloudflare secrets. Do not remove the Vercel endpoint until parity tests pass and the website no longer calls it.
