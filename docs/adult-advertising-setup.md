# Adult-sponsored inventory setup

## Delivery plan

The adult-sponsored presentation is maintained as one integrated implementation. Changes are reviewed together and deployed only through the normal release process.

1. **Phase 1 — Safety foundation:** isolate adult inventory, enforce page exclusions and add regression coverage.
2. **Phase 2 — Presentation and controls:** blurred-by-default adult creatives on ordinary browsing surfaces with a Facebook/X-style sensitive-content notice and deliberate View content action; unblurred creatives only for explicit sexual-content searches with adult catalogue matches.
3. **Phase 3 — Integration and verification:** placement coverage, responsive behaviour, privacy, performance and full regression checks.

## Inventory and eligibility behaviour

Vivid keeps this Adsterra 300×250 unit separate from ordinary native/display placements.

- Adult-sponsored inventory may appear on approved ordinary browsing surfaces: Landing page, Home, Discover, Collections, For You, Anime, Newsroom, Cast & Crew and Title Details.
- On those ordinary browsing surfaces, the creative is blurred by default and can be revealed only by a deliberate tap or keyboard activation of the clearly labelled View content control. The notice explains that Vivid has blurred the adult-sponsored creative.
- On Search, adult inventory appears only when the query explicitly expresses sexual-content intent and at least one returned catalogue result carries the source adult flag. In that context the creative is unblurred.
- Non-explicit searches do not load adult inventory. Ratings such as R, TV-MA or NC-17 alone are not a qualifying signal.
- Watch, Watch Rooms, authentication, account, donation, Kids and playback surfaces are excluded.
- Kids profiles and browser Do Not Track or Global Privacy Control signals suppress all Vivid advertising requests.
- No age-verification provider, age claim, checkbox or profile field is part of this implementation.

## Creative presentation

The 300×250 iframe is placed in a labelled Adult sponsored slot near the bottom of an eligible surface and requested lazily as the slot approaches the viewport. On narrow screens the creative is scaled proportionally to fit without horizontal scrolling. A full-size sensitive-content notice covers the blurred iframe, identifies the content as explicit, explains Vivid's protective action and offers a deliberate View content action. The iframe cannot be interacted with until the user chooses to view it. Revealing one creative does not persist a site-wide preference.

No popunder, autoplay, sticky overlay, forced redirect, intrusive warning or playback interruption is used. Adult inventory remains separate from standard Adsterra placements. Live creative rendering must still be verified in a deployed browser; automated tests can validate the placement and interaction logic but cannot certify the third-party creative itself.
