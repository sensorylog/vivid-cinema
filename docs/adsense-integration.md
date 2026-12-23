# Google AdSense integration — activation gate

## Current state

The shared advertising manager contains a staged AdSense display-unit integration using the publisher ID and responsive ad-unit ID supplied for Vivid Cinema.

**AdSense is deliberately disabled** in `scripts/advertising.js` (`ADSENSE_CONFIG.enabled: false`). No Google AdSense script or ad request is made by this integration while the switch is false.

The publisher declaration is present in the root `ads.txt`:

```
google.com, pub-6559393992371691, DIRECT, f08c47fec0942fa0
```

## Do not activate until every gate is satisfied

1. **Site approval:** Confirm the exact production domain is added and approved in the AdSense account. The provided publisher/ad-unit identifiers alone do not establish site approval.
2. **Content and rights review:** Review each candidate page and all content, embedded media, outbound playback links, user-generated content and third-party advertisements. Do not monetize pages containing infringing or otherwise policy-ineligible material. In particular, do not place AdSense on framed/embedded third-party playback pages, Watch/player surfaces, adult inventory surfaces, or pages where the ad could be confused with play, download, navigation or payment controls.
3. **Standalone-app exclusion:** Keep AdSense limited to eligible browser website sessions. The runtime explicitly suppresses it in installed/PWA standalone display mode. Do not add AdSense to Windows/Android application surfaces or app-embedded software views.
4. **CSP compatibility:** Vivid currently uses a static allowlist Content-Security-Policy in `_headers`. Google's current AdSense CSP guidance supports strict CSP with per-response nonces and `strict-dynamic`; it warns that domain allowlists are not supported for AdSense and that restrictive policies may disrupt serving. Do not weaken the existing site-wide CSP with broad `https:`, `unsafe-inline` or `unsafe-eval` allowances merely to make ads load. A nonce-capable response/header strategy must be designed and tested first.
5. **Privacy and consent:** Before activation, update the Privacy Notice and Cookie & Storage Policy to accurately describe Google as an advertising provider and the information it may process. Confirm the consent/choice requirements applicable to the actual audience and regions served. Keep Kids-profile and Global Privacy Control/Do Not Track suppression.
6. **Placement review:** Re-check the configured candidate anchors and ensure there is adequate separation from controls and other ad formats. The staged candidates are limited to catalogue/editorial pages; they are not approved for automatic activation. The existing adult-sponsored Adsterra module is also eligible on these same browsing surfaces, so AdSense must remain off until those adult creatives are removed from any Google-enabled page or a separate, policy-safe page set is established.

## Implementation behavior when approved

- Uses the supplied publisher ID `ca-pub-6559393992371691` and ad-unit ID `9430062600`.
- Loads the AdSense library once, asynchronously, only when an eligible slot approaches the viewport.
- Uses the responsive auto-format unit attributes supplied by Google.
- Shares Vivid's standard ad-request session budget and fails closed when session storage is unavailable.
- Honors privacy opt-out signals and excludes installed standalone app experiences.
- Leaves Adsterra configuration and its existing placement behavior unchanged.

## Activation procedure

Only after all gates above are complete, change `ADSENSE_CONFIG.enabled` to `true`, then run the advertising placement tests, verify CSP reports and browser console/network behavior on the approved production domain, and inspect mobile/desktop rendering. Confirm actual ad serving in the AdSense account; a successful script load is not proof of fill or account approval.

## Official references

- [AdSense Program policies](https://support.google.com/adsense/answer/48182)
- [Google Publisher Policies and Restrictions](https://support.google.com/adsense/answer/10008391)
- [AdSense CSP integration guidance](https://support.google.com/adsense/answer/16283098)
- [ads.txt guide](https://support.google.com/adsense/answer/12171612)
