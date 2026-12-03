# Phase 2 — native Vivid application

**Branch:** `rebuild/android-native-v1`  
**PR policy:** all five phases remain in this single branch and one final PR.  
**Status:** Native account foundation implemented; profile/catalogue integration in progress.

## Delivered in this Phase 2 slice

- Replaced the Phase 1 placeholder screen with a native Jetpack Compose account experience.
- Added Firebase Authentication and Firebase App Check dependencies.
- Added a Firebase bootstrap that consumes native app configuration from Gradle properties or CI environment variables. It intentionally does not reuse the website's Web app ID as an Android app ID.
- Added debug App Check provider for development and Play Integrity for release builds.
- Implemented email/password sign-in, account creation, email verification, password-reset requests and sign-out.
- Enforced the verified-email gate before an account can advance.
- Added native Firestore bootstrap for the Main Profile, matching the existing profile schema and Firestore rules.
- Added Cloudflare profile-summary and profile-PIN API integration, including no-PIN selection, PIN challenge and server verification.
- Ported the existing 600,000-iteration PBKDF2-HMAC-SHA256 PIN verifier format; plaintext PINs and derived verifiers are not persisted.
- Added Firebase custom-token exchange and verifies UID, profileId and profileSessionId claims before unlocking.
- Added Android Keystore AES-GCM storage for the opaque profile session ID, plus server-backed session validation and restore.
- Kept content/profile access locked until the server-issued Vivid profile session is validated. An account Firebase token alone is not sufficient.
- No demo credentials, mock account or fake catalogue data.

## Security decisions preserved

- Register Android under the existing Firebase project `vivid-cinema`, keeping existing Firebase UIDs.
- Do not store plaintext passwords or PINs.
- Do not expose service-account credentials in the app.
- Keep the existing browser Turnstile App Check path unchanged.
- Do not bypass profile PIN challenges, custom-token claims, Kids restrictions or profile-session expiry.
- Native API requests will need explicit server-side Firebase token, profile claim and App Check verification; absence of a browser Origin header must not be treated as authorization.

## Remaining Phase 2 implementation

1. **Profile security completion:** add profile creation/edit/delete and PIN management; complete post-selection legacy-data migration; test five-attempt/15-minute lockout, eight-hour absolute session and 30-minute idle expiry end-to-end.
2. **Native Cloudflare access:** add native-specific App Check verification and explicit client authentication on the affected Workers. Do not relax website Origin validation.
3. **Google sign-in:** use Android Credential Manager and link to the existing Firebase account.
4. **Verification email parity:** migrate the Vivid-branded verification endpoint to Cloudflare and test web/native parity before removing Vercel.
5. **Catalogue/search:** adapt the existing TMDB discovery and search contracts, keep API configuration out of source where possible, and apply Vivid adult/Kids and title-eligibility policies server-side or through verified policy data.
6. **Profile-scoped data:** watchlist, viewing progress, account/profile settings and offline entitlement state.
7. **Acceptance:** unit/instrumentation tests for authentication state, email verification, profile boundary, Kids restrictions, API outage and process recreation.

## External setup dependency

Firebase Console access is required to register the Android app under `vivid-cinema`, obtain its native Firebase App ID, add SHA-256 fingerprints, and register the development App Check debug token. The build accepts:

- `VIVID_FIREBASE_API_KEY`
- `VIVID_FIREBASE_APP_ID` (native Android app ID, not the web app ID)
- `VIVID_FIREBASE_PROJECT_ID=vivid-cinema`

The app compiles without these values and presents a configuration-required state. This is deliberate: no credential is fabricated or committed.
