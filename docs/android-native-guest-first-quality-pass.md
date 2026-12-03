# Android guest-first and premium quality pass

Branch: `rebuild/android-native-v1`

## Implemented in this pass

- First-launch welcome choice: Sign in, Create your free account, or Continue as Guest.
- Guest catalogue discovery and search do not create a Firebase user or a fake profile.
- Guest users can open the existing two-player embed screen; third-party availability remains provider-dependent.
- Guest mode exposes account entry points without granting account-only library, profile, premium entitlement, or download privileges.
- Signed-out users return to the welcome choice rather than being trapped on the sign-in form.
- Profile list results are cached briefly to avoid duplicate profile API calls during the same startup sequence.
- Profile API rate-limit responses respect the server's retry-after interval and show a visible cooldown instead of encouraging repeated requests.

## Root-cause findings

The old app state machine treated a signed-in, email-verified Firebase user with a valid server-issued profile session as the only valid entry state. A user without that session was sent to the profile chooser, and there was no guest branch. This incorrectly made account/profile security a prerequisite for basic catalogue discovery.

Startup also performed profile restoration and a separate profile chooser load. Both paths called the profile API; profile retrieval additionally checked/created the owner profile. Repeated retries could amplify server rate limits. The new short-lived in-memory cache reduces redundant requests without persisting profile data or weakening server authorization.

## Product acceptance requirements

1. Fresh install opens the three-choice welcome screen.
2. Continue as Guest enters the catalogue without Firebase sign-in, profile creation, profile session claims, or Firestore writes.
3. Guest can browse trending titles, search, view title metadata, and open the two existing embed player choices.
4. Guest cannot write a cloud watchlist, sync viewing history, create/switch profiles, download protected files, or access paid anime.
5. Tapping an account-only action explains why sign-in is needed and preserves the user's place when they return.
6. Sign in/create account returns to the normal secure profile flow. Existing users with a valid profile session can resume without repeated prompts.
7. Sign-out returns to the welcome screen.
8. Profile PIN, Kids filtering, Firebase App Check, backend rate limits, subscription checks, download grants, and profile-session validation remain server-enforced.
9. Rate-limited requests show the server retry delay and cannot be spammed with an immediate retry button.
10. Guest catalogue and search work when Firebase configuration is missing or Firebase is temporarily unavailable, provided the public catalogue configuration is available.

## Deeper release-quality audit still required

- Verify guest watch playback on physical ARM64 devices and validate provider terms/availability; do not assume every third-party embed supports every title or region.
- Build a true title-details experience with cast, runtime, genres, seasons/episodes, trailers, maturity metadata, and clear provider availability.
- Make account-only actions contextual: save/favourite, continue watching sync, profile management, downloads, and premium anime should explain the benefit and preserve state through sign-in.
- Verify premium boundary end-to-end: Vivid remains free for non-premium content; only the vast anime catalogue is subscription-gated; entitlement checks remain server-side.
- Review every navigation/back-stack path, process recreation, deep links, configuration changes, and offline recovery.
- Test poor networks, timeouts, empty catalogue, HTTP 429/5xx, malformed provider data, unavailable posters, expired sessions, Firebase outages, and App Check failures.
- Measure startup time, memory, scrolling, image caching, and player startup on low-memory/low-end Android devices; use bounded image sizes and avoid eager loading large lists.
- Add accessibility semantics, scalable text, contrast checks, focus order, and touch-target validation.
- Verify no guest identifiers, Firebase credentials, profile claims, download grants, or private viewing data are written to persistent storage.
- Add Compose UI tests for first launch, guest entry, guest-to-account transitions, sign-out, and account-only action gates.
- Re-run full Android CI and physical device validation after the final code changes. A successful compile is not proof of playback/provider correctness.

## Release gate

No PR is opened and no changes are merged to `main` by this pass. The implementation remains on the native Android rebuild branch until the full five-phase acceptance criteria and regression suite are satisfied.
