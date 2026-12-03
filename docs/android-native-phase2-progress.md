# Phase 2 — native Vivid application

**Branch:** `rebuild/android-native-v1`  
**PR policy:** all five phases remain in this single branch and one final PR.  
**Implementation status:** Phase 2 feature implementation is in place; CI and external Firebase/Cloudflare configuration are the remaining activation gates.

## Delivered

### Native identity and account

- Native Jetpack Compose account screens; no WebView-based app shell.
- Firebase email/password sign-in, account creation and password-reset flow.
- Native Google sign-in using Android Credential Manager and Firebase Google credentials.
- Root `users/{uid}` account record synchronization using the existing Firestore schema.
- Verified-email gate before profile/catalogue access.
- Vivid-branded email verification through the new Cloudflare `/api/send-verification` endpoint, including server-generated Firebase action links, Resend delivery, UID rate limiting and no-origin native App Check validation.
- Website Vercel verification endpoint is not removed or changed; web cutover remains a separately tested operation.

### Profile security and management

- Main Profile bootstrap with the existing Firestore profile schema.
- Existing Cloudflare profile listing, creation, update and deletion APIs.
- Profile chooser, PIN challenge, PIN verification, profile custom-token exchange and claim validation.
- Existing 600,000-iteration PBKDF2-HMAC-SHA256 PIN proof format; four-digit PINs and derived proofs are never persisted.
- PIN set, change and remove flows; existing server-side attempt lockout and parent PIN rules remain authoritative.
- Profile-session restore and validation against the existing 8-hour absolute / 30-minute idle policy.
- Opaque profile-session ID encrypted with Android Keystore AES-GCM.
- Profile-specific Firestore favourites and Watch Later collections using existing security rules.
- Restartable migration of all eleven existing account-level library collections into the Main Profile. It compares timestamps, verifies copied documents server-side, writes the existing migration marker, and never deletes the legacy source data.
- Kids profiles can be created and managed by an adult/Main Profile. Age bands, search/autoplay settings, rating limits and blocked-title/genre rules are represented in the native profile model.
- Kids discovery/search filters use TMDB US content certifications. Unknown ratings fail closed for Kids profiles.

### Catalogue and Premium

- Native TMDB trending catalogue and multi-search, reusing the same public TMDB key already shipped by the website.
- Poster artwork via Coil and native Compose layouts.
- Profile-specific favourites and Watch Later write/read.
- Native Anime Premium membership status from the existing Cloudflare membership endpoint.
- Secure Paystack card/mobile-money checkout handoff through the existing Cloudflare checkout endpoint. The app accepts a two-letter billing country code; Ghana is the initial UI default, not a forced account location.
- Premium entitlement remains server-confirmed; the client never grants its own membership.

### Native API security

- Native API calls send Firebase ID tokens and Firebase App Check tokens.
- Cloudflare profile, Premium and branded verification paths require valid App Check attestations for requests marked `X-Vivid-Client: android-native`.
- Cloudflare checks the App Check token's Firebase App ID against `VIVID_ANDROID_FIREBASE_APP_IDS` (comma-separated debug and release app IDs). The older singular `VIVID_ANDROID_FIREBASE_APP_ID` is accepted as a fallback.
- Website Origin/Turnstile behavior remains separate and unchanged.
- No service-account key is embedded in the APK.

## External activation required

The repository changes are not a substitute for Firebase Console and Cloudflare account access. These values must be configured before live native sign-in and native Cloudflare requests can succeed.

### Gradle / CI properties

- `VIVID_FIREBASE_API_KEY`
- `VIVID_FIREBASE_PROJECT_ID=vivid-cinema`
- `VIVID_FIREBASE_DEBUG_APP_ID` — Firebase Android app registered for package `com.vividcinema.app.dev`
- `VIVID_FIREBASE_RELEASE_APP_ID` — Firebase Android app registered for package `com.vividcinema.app`
- `VIVID_GOOGLE_WEB_CLIENT_ID` — OAuth Web client ID from the same Firebase project
- `VIVID_TMDB_API_KEY` is optional because the native build defaults to the already-public key in `scripts/config.js`.

The compatibility property `VIVID_FIREBASE_APP_ID` can be used as a fallback for both variants, but separate debug/release Firebase app registrations are recommended.

### Firebase Console

1. Register both Android package IDs under the existing `vivid-cinema` Firebase project.
2. Add the appropriate SHA-256 fingerprints for the development and eventual release certificates.
3. Enable Google as an Authentication provider and configure the OAuth Web client ID.
4. Enable Play Integrity App Check for the release app.
5. Register the debug App Check token generated by the development app. Never ship a debug token in release.

### Cloudflare

Configure the following Worker/Pages variables and secrets:

- `VIVID_ANDROID_FIREBASE_APP_IDS` — comma-separated native debug and release Firebase App IDs.
- Existing `FIREBASE_SERVICE_ACCOUNT_JSON` with permission to verify Firebase ID/App Check tokens and `firebaseauth.users.sendEmail`.
- `RESEND_API_KEY` and `VIVID_EMAIL_FROM` for branded verification mail.
- Existing Premium/Paystack configuration for live checkout.

The website's existing verification endpoint should remain in place until the new Cloudflare endpoint is tested against both web and native flows and the website is deliberately switched.

## Boundaries and honest limitations

- This is the Phase 2 app foundation and catalogue/library experience. Native playback, player recovery, downloads, offline HLS/DASH, torrent transfers, and media source adapters belong to Phases 3 and 4.
- No Watch Together / Watch Rooms feature is included.
- No production signing, production APK, Play Store release or release credential is configured.
- Google sign-in remains unavailable until the Web OAuth client ID and Firebase Android app fingerprints are configured.
- Native Firebase/Cloudflare flows remain configuration-gated until the external values above are added.
- Kids certification uses TMDB US classifications for the current native catalogue implementation; unknown classifications are hidden rather than guessed.

## Acceptance gates

- [ ] Latest CI completes Kotlin compilation, unit tests and debug APK assembly.
- [ ] CI verifies torrent native ABI packaging and JNI load (Phase 1 foundation).
- [ ] Development Firebase app registration and App Check debug token are configured.
- [ ] Cloudflare native App Check App ID allowlist and Resend secrets are configured.
- [ ] Live sign-in, Google sign-in, branded verification, profile/PIN lifecycle, Kids filtering, library persistence, membership and Paystack handoff are smoke-tested against the real Vivid Firebase/Cloudflare project.
