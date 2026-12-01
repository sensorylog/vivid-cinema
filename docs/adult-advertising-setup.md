# Adult-sponsored inventory setup

## Delivery plan

All three phases are delivered together in one pull request. No phase is merged or deployed independently.

1. **Phase 1 — Safety foundation:** isolate adult inventory, enforce page exclusions, preserve server-issued age eligibility, and add regression coverage.
2. **Phase 2 — Presentation and controls:** blurred-by-default adult creatives on ordinary browsing surfaces with explicit tap-to-reveal; unblurred creatives only for eligible explicit adult searches.
3. **Phase 3 — Integration and verification:** placement coverage, responsive behaviour, privacy, performance, and full regression checks.

Age eligibility remains fail-closed until the Yoti provider credentials, dedicated Firebase Auth permissions and explicit legal-approval gate are configured in Cloudflare. The presence of UI, a profile field, or a Turnstile pass is never proof of age.


Vivid keeps this Adsterra 468×60 unit separate from ordinary native/display placements. The client loads it only when all applicable checks pass:

- Every eligible surface requires a signed-in Firebase ID token with the server-issued `adultAdsEligible: true`, `adultAdsProvider: "yoti"` and unexpired `adultAdsExpiresAt` claims. Search placements are unblurred only for an unambiguous explicit-sexual-content query with a returned TMDB `adult: true` result; all other placements remain blurred until tapped.
- The active profile is not a Kids profile and the browser has not signalled Do Not Track / Global Privacy Control.
- Adult inventory is available on approved ordinary browsing surfaces (Landing page, Home, Discover, Collections, For You, Anime, Newsroom, Cast & Crew, and Title Details) and Search. Ordinary browsing placements are blurred by default and reveal only after a deliberate tap. Search placements are unblurred only when the query has explicit sexual intent and the returned catalogue includes an explicitly adult item. All Watch pages, Watch Rooms, authentication, account, age-verification, donation, Kids and playback surfaces are excluded.

## Age verification provider integration

Vivid uses **Yoti Age Verification Service** as the first production provider adapter. The hosted provider flow offers global age estimation and document-scan verification, and returns a server-side result for an `OVER 18` check. Yoti receives the evidence needed for the selected method; Vivid does not upload, store, or receive the user's ID image, selfie, or date of birth. See the provider's [Age Verification overview](https://developers.yoti.com/age-verification) and [result API](https://developers.yoti.com/age-verification/results).

The Cloudflare Pages Functions implement two authenticated endpoints:

- `GET /api/age-attestation/status` returns only whether the feature is enabled; it never reveals which configuration item is missing.
- `POST /api/age-attestation/start` verifies the Firebase account, creates a short-lived Yoti session and returns the hosted verification URL.
- `POST /api/age-attestation/complete` retrieves the result directly from Yoti using server credentials, checks the session ID, SDK ID, random reference, `OVER` threshold, final `COMPLETE` status, age result and accepted method, then sets the Firebase custom claim.

The callback state is signed by a Cloudflare secret and bound to a keyed hash of the Firebase UID. The public status endpoint is also checked before adult inventory is rendered; its result is cached for at most 60 seconds in session storage as feature availability only, never as proof of age. Turning the legal-approval flag off disables new sessions and adult ad rendering after that short cache window. The Yoti reference contains no account identifier. Firebase custom claims are merged rather than overwritten. A successful result grants `adultAdsEligible: true` for 365 days; the client requires both the claim and an unexpired server-set `adultAdsExpiresAt`. Pending, failed, mismatched, expired or unavailable verification never grants eligibility.

### Required Cloudflare Pages secrets

Configure these as **Cloudflare Pages production secrets**, not repository variables or frontend settings:

- `YOTI_AGE_API_KEY` — API key generated in Yoti Hub.
- `YOTI_AGE_SDK_ID` — Age Verification service SDK ID from Yoti Hub.
- `AGE_ATTESTATION_STATE_SECRET` — a cryptographically random secret of at least 32 bytes.
- `AGE_ATTESTATION_LEGAL_APPROVAL` — set to `true` only after Ghana DPC registration and the required privacy/legal review are complete; leave unset or false beforehand.
- `AGE_ATTESTATION_FIREBASE_SERVICE_ACCOUNT_JSON` — a dedicated Firebase service-account JSON for this integration, restricted to the Vivid project.
- `FIREBASE_PROJECT_ID` — `vivid-cinema`.

Grant this dedicated service account only `firebaseauth.users.get` and `firebaseauth.users.update` through a custom IAM role where possible (or the broader `roles/firebaseauth.admin` role if a custom role is not practical). It must be able to verify Firebase ID tokens, retrieve existing custom claims, and write the merged age claim. Never reuse a frontend key or put Yoti API keys, Firebase private keys or the state-signing secret in source control.

The Yoti session offers facial age estimation at a conservative 21+ threshold and document/Digital ID checks at 18+. This lets an 18–20-year-old use an age-bearing ID method rather than relying on a facial estimate. Yoti documents Ghanaian passports, national ID cards and driving licences in its supported-document list. See the [Yoti Age Verification privacy notice](https://www.yoti.com/privacy/age-verification/) and [supported documents](https://developers.yoti.com/identity-verification/supported-documents).

Yoti requires organisation onboarding and API credentials before the hosted flow can be used. **Do not activate production credentials or enable live age checks until Vivid's outstanding Ghana Data Protection Commission registration and required privacy/legal review have been completed.** Until all required secrets are configured and those prerequisites are cleared, the API returns a controlled unavailable response and adult advertising remains disabled. Turnstile remains a separate anti-bot/App Check control; passing it is never treated as proof of age.

### Cloudflare Privacy Pass option

Cloudflare Privacy Pass attribute attestation remains the preferred future privacy enhancement. Its production age-attribute deployment is a managed Cloudflare engagement that requires Cloudflare to provision the issuer and coordinate the attester, client flow and origin redemption. It is not a self-serve Turnstile feature. The Yoti adapter provides a deployable age-check path while that separate Cloudflare engagement is unavailable. See [Cloudflare's deployment model](https://developers.cloudflare.com/privacy-pass/concepts/deployment-models/) and [production deployment requirements](https://developers.cloudflare.com/privacy-pass/production-deployment-testing/).


## Creative presentation

The 468×60 iframe is placed in a compact, labelled Sponsored slot at the bottom of the eligible surface. On narrow screens the creative is scaled proportionally to fit without horizontal scrolling. No popunder, autoplay, sticky overlay, forced redirect, or playback interruption is used. Live creative rendering must still be verified in a deployed browser with an eligible test account.


## Phase 2 — Presentation behaviour

- Ordinary browsing and title-detail placements render blurred by default with a small, accessible "Tap to reveal" control.
- The reveal action is local to the current creative; no persistent reveal preference is stored.
- Search results remain blurred unless the query is explicitly sexual and at least one returned result carries the source adult-catalogue flag.
- Search eligibility and every placement still require the server-issued `adultAdsEligible` claim and must respect Kids mode, Do Not Track and Global Privacy Control.
- No popups, automatic redirects, autoplay or hidden click-through layers are introduced.
