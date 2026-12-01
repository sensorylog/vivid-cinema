# Adult-sponsored inventory setup

## Delivery plan

All three phases are delivered together in one pull request. No phase is merged or deployed independently.

1. **Phase 1 — Safety foundation:** isolate adult inventory, enforce page exclusions, preserve server-issued age eligibility, and add regression coverage.
2. **Phase 2 — Presentation and controls:** blurred-by-default adult creatives on ordinary browsing surfaces with explicit tap-to-reveal; unblurred creatives only for eligible explicit adult searches.
3. **Phase 3 — Integration and verification:** placement coverage, responsive behaviour, privacy, performance, and full regression checks.

Phase 1 must remain fail-closed while the production age-attestation service is not provisioned. The presence of UI or an account profile field is never proof of age.


Vivid keeps this Adsterra 468×60 unit separate from ordinary native/display placements. The client loads it only when all applicable checks pass:

- Every eligible surface requires the signed-in Firebase ID token to contain the server-issued custom claim `adultAdsEligible: true`. Search placements are unblurred only for an unambiguous explicit-sexual-content query with a returned TMDB `adult: true` result; all other placements remain blurred until tapped.
- The signed-in Firebase ID token contains the server-issued custom claim `adultAdsEligible: true`.
- The active profile is not a Kids profile and the browser has not signalled Do Not Track / Global Privacy Control.
- Adult inventory is available on approved ordinary browsing surfaces (Home, Discover, Collections, For You, Anime, Newsroom, Cast & Crew, and Title Details) and Search. Ordinary browsing placements are blurred by default and reveal only after a deliberate tap. Search placements are unblurred only when the query has explicit sexual intent and the returned catalogue includes an explicitly adult item. All Watch pages, Watch Rooms, authentication, account, donation, Kids and playback surfaces are excluded.

## Cloudflare age-proof integration (not yet provisioned)

The intended privacy-preserving provider is **Cloudflare Privacy Pass attribute attestation**, not Turnstile alone. Cloudflare documents an age-attribute deployment in which Cloudflare operates the Attester and Issuer and Vivid remains the Origin. A production Privacy Pass deployment is a managed Cloudflare engagement, not a self-serve Turnstile setting. It requires Cloudflare to provision an issuer and work with Vivid on the attester, client flow, issuer authentication, and origin-side token redemption.

Turnstile may be used as an anti-bot signal inside an attestation flow, but a successful Turnstile Siteverify response only confirms a browser challenge passed; it does **not** establish that a visitor is 18+. Never mint `adultAdsEligible` from Turnstile success alone.

Until Cloudflare provisions the production age-attribute deployment and Vivid verifies redeemed age proofs server-side, do not set `adultAdsEligible`. Do not set it from client-side JavaScript, a checkbox, localStorage, a user-editable profile field, or Kids Mode being disabled. The adult creative remains fail-closed and no adult-provider request is sent.

Operational prerequisite: contact Cloudflare to request a Privacy Pass attribute-attestation deployment for an `age_over_18` claim. Configure the resulting issuer/attester endpoints, public verification keys, and any required mTLS credentials as server-side Cloudflare secrets/bindings only. Never put issuer secrets or mTLS credentials in frontend code, Firebase custom claims, or this repository.

The external Adsterra creative tag is loaded on demand from `https://bancadeltempoidea.org/22/d7eb6eecb2e0385e9cc5c79f07aad65c`; it is not added to the service-worker precache, shared ad runtime, or ordinary Adsterra placement configuration.

## Creative presentation

The 468×60 iframe is placed in a compact, labelled Sponsored slot at the bottom of the eligible surface. On narrow screens the creative is scaled proportionally to fit without horizontal scrolling. No popunder, autoplay, sticky overlay, forced redirect, or playback interruption is used. Live creative rendering must still be verified in a deployed browser with an eligible test account.


## Phase 2 — Presentation behaviour

- Ordinary browsing and title-detail placements render blurred by default with a small, accessible "Tap to reveal" control.
- The reveal action is local to the current creative; no persistent reveal preference is stored.
- Search results remain blurred unless the query is explicitly sexual and at least one returned result carries the source adult-catalogue flag.
- Search eligibility and every placement still require the server-issued `adultAdsEligible` claim and must respect Kids mode, Do Not Track and Global Privacy Control.
- No popups, automatic redirects, autoplay or hidden click-through layers are introduced.
