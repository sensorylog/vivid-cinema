# Phase 1 — Firebase, Cloudflare and profile-session contract audit

**Repository:** `sensorylog/vivid-cinema`  
**Branch:** `rebuild/android-native-v1`  
**Status:** Repository inspection complete for the contracts below; implementation remains pending.

## 1. Existing Firebase identity

Source inspected: `scripts/firebase.js`, `scripts/auth.js`, `scripts/profiles.js`.

- The website initializes the Firebase project from `init.json`; the verified project ID in the existing rebuild baseline is `vivid-cinema`.
- The web client uses Firebase JS SDK 12.19.0, Firebase Authentication and Firestore.
- Email/password sign-up and sign-in use Firebase Authentication. Google sign-in uses the web SDK's popup/redirect flow.
- The website writes the account profile under `users/{uid}`; household profiles are stored under `users/{uid}/profiles/{profileId}`.
- Native Android must use a Firebase Android app registration in the same Firebase project, not a new Firebase project or a duplicate user database. Existing UIDs remain the identity key.
- The checked-in web Firebase configuration is public client configuration. It is not a service credential. Never put Firebase Admin service-account credentials, private keys, Cloudflare API tokens or R2 secrets in the APK.

## 2. Profile selection is a security boundary, not a UI preference

Sources inspected: `scripts/profiles.js`, `scripts/profile-selector.js`, `cloudflare/functions/api/profile-pin.js`, and the profile service helpers.

The native app must preserve the existing profile session protocol:

1. Authenticate the account with Firebase.
2. Fetch profile summaries through the existing Cloudflare API using a Firebase ID token.
3. For a profile without a PIN, request the server-side profile selection operation.
4. For a PIN-protected profile, obtain the challenge salt and work factor, derive the verifier client-side using the existing PBKDF2 contract, and submit the verifier—not the plaintext PIN.
5. Cloudflare verifies the PIN, applies rate limiting and lockout, creates a profile session, and mints a Firebase custom token with the `profileId`, `profileSessionId` and `isKids` claims.
6. The Android client signs in with that custom token. All profile-scoped reads and writes must use the resulting claims and existing Firestore paths.
7. Profile sessions have an eight-hour absolute lifetime and a 30-minute idle timeout. Restore/validate operations must be preserved.
8. PIN attempts are rate-limited and lock after five incorrect attempts for 15 minutes; the service also applies a broader request rate limit.
9. Kids-profile boundaries and parent authorization are enforced server-side. Do not implement Kids restrictions only in Compose UI.

**Critical:** Do not bypass profile selection by signing in with the ordinary account token and reading another profile's collections. Do not store plaintext PINs or profile PIN hashes in Android preferences or logs.

## 3. App Check requires a native design

Source inspected: `scripts/firebase.js` and `docs/cloudflare-turnstile-app-check-setup.md`.

- The website uses a custom Firebase App Check provider backed by Cloudflare Turnstile.
- The existing browser flow is specifically a browser proof: Turnstile token -> same-origin `/api/app-check` -> Cloudflare Siteverify -> short-lived Firebase App Check custom token -> Firebase App Check exchange.
- That endpoint is tied to browser hostname/action verification and the existing web Firebase app registration. It is not automatically a valid native Android App Check provider.
- Native Android must be registered as its own Firebase app in the same project and use a native App Check provider. Evaluate Play Integrity support and the app's eventual distribution requirements before enabling enforcement.
- Keep the existing website Turnstile/App Check path intact. Do not weaken enforcement for the website to make Android work.
- During development, use a separate debug App Check provider and debug token. Never ship debug tokens or enable debug attestation in the final APK.

## 4. Cloudflare API integration

Source inspected: `scripts/cloudflare-api.js`, `cloudflare/functions/api/profile-pin.js`, and the Cloudflare profile endpoint contract identified by repository search.

- The website's canonical API origin is `https://vivid-cinema.pages.dev`.
- Browser and local-origin clients use the same-site API helper; Electron/Capacitor clients are redirected to the canonical Cloudflare Pages origin.
- Native Android should use an explicit HTTPS base URL and Retrofit/OkHttp. Send Firebase ID tokens in `Authorization: Bearer <token>` as the existing API expects.
- Native HTTP clients do not gain browser CORS protections, and an `Origin` header is not an authentication mechanism. Worker routes must authenticate the Firebase token and authorize the user's UID/profile/entitlement on every protected operation.
- Audit all routes used by the Android app for browser-only Origin checks, Turnstile assumptions, cookies, redirects, and same-origin credentials. Reuse compatible routes; add native-compatible contracts only where necessary.
- The website currently calls `https://vivid-cinema-api.vercel.app/api/send-verification` from `scripts/auth.js`. The implementation in `api/send-verification.js` was inspected. It verifies the Firebase ID token (including revocation), permits only email/password provider accounts, loads the canonical Firebase user, returns already-verified status when appropriate, enforces a one-minute per-UID Firestore rate limit, generates a Firebase email-verification action link with a strict allowlist of return destinations, and sends branded HTML/plain text through Resend. The current endpoint requires an approved browser Origin and uses `FIREBASE_SERVICE_ACCOUNT_JSON`, `RESEND_API_KEY`, `VIVID_EMAIL_FROM`, and optional allowed-origin configuration. The native app cannot rely on browser CORS or fake an Origin. Move or deliberately proxy this function through Cloudflare without changing verification semantics, rate limiting, link allowlisting or email content; keep service credentials in Cloudflare secrets. Do not remove the existing Vercel endpoint until parity tests pass and the website has switched to the shared Cloudflare route.

## 5. Windows downloader contract — Android translation requirements

Source inspected: `desktop/download-engine.cjs`, `desktop/preload.cjs`, and existing download integration documentation.

The Windows downloader is an Electron main-process service, not a reusable Android library. It exposes a narrow IPC API to the renderer and currently provides torrent discovery, magnet downloads, per-profile job records, pause/resume/cancel, file selection, progress, local playback and playback-position persistence.

Android must implement equivalent domain behaviour behind native interfaces rather than port Electron IPC or Node APIs:

- A persisted job state machine with stable IDs and account/profile ownership.
- Source metadata separated from the media catalogue identity.
- Explicit permission/capability contract for each source: direct file, HLS/DASH offline, or torrent.
- Retryable versus terminal errors, queue scheduling, pause/cancel semantics and process-death recovery.
- Per-profile library isolation and safe local playback access.
- File selection for multi-file torrents/season packs, if torrent support passes validation.
- Storage abstraction that supports app-private storage by default and SAF-selected destinations. Keep partial/resumable working data in app-controlled storage where required, then export/move completed files safely when a selected document provider cannot provide random-access semantics.

Torrent decision remains **OPEN**. The Windows code uses WebTorrent 1.9.7 and torrent-search-api 2.1.4; this does not prove that libtorrent4j is an equivalent drop-in replacement. The Android proof of concept must test metadata discovery, DHT/tracker connectivity, file selection, piece verification, fast resume after process death, pause/cancel cleanup, IPv4/IPv6, ABI packaging, battery/thermal behaviour and Android background restrictions. Discovery sources and torrent content must be rights-reviewed; public index availability is not permission to download copyrighted material.

## 6. Native project issues to resolve before feature implementation

- Current `android-native/app/build.gradle.kts` uses namespace/applicationId `com.vividcinema.app`, with `.dev` appended only for debug. This is a sensible parallel-install development identity, but release identity is deliberately not decided now.
- Current app `minSdk = 26`; the candidate libtorrent4j line found in Phase 1 research may require API 28. Do not raise minSdk based on a candidate library until the torrent decision is made and the target-device requirement is assessed.
- Current manifest has INTERNET permission and cleartext disabled; notification, foreground transfer, media and storage permissions/components must be added only alongside their implementations.
- The version catalog pins candidate AGP/Kotlin/Compose/Media3/Firebase/Room versions. Validate the full Gradle/JDK/AGP/Kotlin matrix and wrapper before adding broad dependencies. Do not assume version numbers are compatible merely because each artifact exists.
- No production signing or release automation is in scope. Development APK CI must not publish a production-signed artifact or alter the existing Android release workflows.

## 7. Phase 1 exit criteria

Phase 1 is not complete until all of the following are checked in and verified:

- [x] Windows downloader behaviour and Electron boundary documented.
- [x] Firebase account identity and Firestore profile paths mapped.
- [x] Profile PIN/session security protocol mapped.
- [x] Website Turnstile App Check versus native App Check gap documented.
- [x] Cloudflare API origin and bearer-token contract documented.
- [ ] Verification-email backend implementation and Cloudflare migration contract fully inspected.
- [ ] Native Firebase Android app registration/configuration requirements confirmed without committing secrets.
- [ ] Gradle wrapper, JDK, AGP and Kotlin compatibility build verified.
- [ ] Torrent Android proof of concept completed; decision recorded as go/no-go with test evidence.
- [ ] Download source authorization contract and provider capability inventory agreed.

Only after these gates are satisfied should the project lock the complete module interfaces and move into the main Phase 2 implementation.


## 8. Verification-email endpoint — source-level audit completed

Source inspected: `api/send-verification.js` and its caller in `scripts/auth.js`.

Verified behaviour:
- The endpoint accepts POST only (plus OPTIONS), disables caching, and currently requires an approved browser Origin.
- It requires a Bearer Firebase ID token and verifies it with revocation checking through Firebase Admin.
- It only sends this verification email for Firebase email/password accounts; Google-authenticated accounts are rejected with a specific response.
- It loads the authoritative Firebase user by UID, checks for an email address and returns `alreadyVerified` without sending if the address is already verified.
- It enforces a 60-second resend interval per UID using the `emailVerificationRateLimits` Firestore collection and a transaction.
- It generates a Firebase email-verification action link with a fixed Vivid continue URL and only two permitted return destinations.
- It sends branded HTML and plain-text email using Resend. Provider timeout is 12 seconds.
- Secrets/configuration currently used: `FIREBASE_SERVICE_ACCOUNT_JSON`, `RESEND_API_KEY`, `VIVID_EMAIL_FROM`, and optional `VIVID_ALLOWED_ORIGINS`.
- The endpoint returns structured error codes; the website caller relies on those codes for user-facing handling.

Native-compatible migration requirements:
1. Preserve the same endpoint semantics and structured response codes.
2. Verify Firebase ID tokens server-side and continue to key all operations by decoded UID.
3. Preserve the provider check, already-verified check, one-minute Firestore rate limit, fixed continue URL and strict return-destination allowlist.
4. Accept originless native HTTPS requests only under the native authentication/App Check policy; retain strict CORS allowlisting for browser requests.
5. Keep Firebase Admin/service-account and Resend credentials exclusively in Cloudflare environment secrets.
6. Switch the website and Android client to the Cloudflare endpoint only after parity tests. Keep the Vercel endpoint until the migration is proven.

## 9. Native build pipeline audit

Sources inspected: `android-native/gradle/libs.versions.toml`, `android-native/app/build.gradle.kts`, `android-native/gradle.properties`, and `.github/workflows/android-native-ci.yml`.

- The workflow provisions Temurin JDK 21, Android SDK 36, and Gradle 9.5.0, then runs debug unit tests and assembles a debug APK.
- The workflow uploads the debug APK as a 14-day artifact; it does not perform a production signing or public release.
- The native project does not currently contain a Gradle wrapper (`gradle/wrapper/gradle-wrapper.properties` was not found). CI pins the Gradle distribution through `gradle/actions/setup-gradle`, which is reproducible in CI, but local developer builds currently depend on an installed Gradle version.
- The version catalog includes candidate dependency versions, but no compatibility verification has yet been recorded for the complete AGP/Kotlin/Gradle/JDK matrix. A green build is still required before the foundation can be called verified.
- A documentation-only commit does not trigger the Android workflow because its push path filter is limited to `android-native/**` and the workflow file. No build result should be inferred from that documentation commit.
