# Adult-sponsored inventory setup

Vivid keeps this Adsterra 468×60 unit separate from ordinary native/display placements. The client loads it only when all applicable checks pass:

- Search uses an unambiguous adult-film query and returned catalogue metadata marks a result with TMDB's explicit `adult: true` flag; or the current title has that flag.
- The signed-in Firebase ID token contains the server-issued custom claim `adultAdsEligible: true`.
- The active profile is not a Kids profile and the browser has not signalled Do Not Track / Global Privacy Control.
- The surface is Search, Title Details, or a normal Watch page. Watch Rooms, homepage, discovery, newsroom, cast/crew and account pages are excluded.

## Required server-side age-verification integration

There is no age-verification provider or verified date-of-birth claim in the current repository. Do not set `adultAdsEligible` from client-side JavaScript, a checkbox, localStorage, a user-editable profile field, or Kids Mode being disabled. A trusted backend must set this custom claim only after completing the chosen 18+ verification process. Until then the creative remains fail-closed and no request is sent to the provider.

The tag is loaded on demand from `https://bancadeltempoidea.org/22/d7eb6eecb2e0385e9cc5c79f07aad65c`; it is not added to the service-worker precache, shared ad runtime, or ordinary Adsterra placement configuration.

## Creative presentation

The 468×60 iframe is placed in a compact, labelled Sponsored slot at the bottom of the eligible surface. On narrow screens the creative is scaled proportionally to fit without horizontal scrolling. No popunder, autoplay, sticky overlay, forced redirect, or playback interruption is used. Live creative rendering must still be verified in a deployed browser with an eligible test account.
