# Google AdSense integration — staged launch

## Current implementation

- Publisher ID: ca-pub-6559393992371691
- Responsive ad unit: 9430062600
- Publisher declaration: root ads.txt
- AdSense is disabled in scripts/advertising.js. No Google ad request is made while the switch is false.
- The initial live candidate is exactly one responsive unit on news.html, after the Vivid editorial feed has at least six story cards.
- Home, Discover, Collections, For You, Anime, People, Title, Search, Watch, Live, account, authentication and payment surfaces do not receive AdSense placements in this phase.
- Newsroom never loads the adult Adsterra runtime. Its existing standard Adsterra sponsored display remains as the fallback while AdSense is disabled; that one unit is suppressed when AdSense is enabled. Other Adsterra inventory remains unchanged elsewhere.
- The unit is labelled Advertisements, lazy-loaded near the viewport, responsive, limited to one request per session, and suppressed for Kids profiles, privacy opt-outs, installed/PWA and desktop-app contexts.
- The AdSense loader requires a per-response script nonce. If the nonce middleware is absent or CSP is missing, the unit removes itself and does not request Google.

## Required launch gates

1. Production domain: confirm that vivid-cinema.pages.dev is the exact site approved in AdSense. The runtime intentionally rejects every other host.
2. Ghana data-protection status: the current Privacy Notice says Vivid's Data Protection Commission registration is outstanding. Do not activate advertising data processing until the controller has confirmed and addressed the applicable registration requirements.
3. Consent platform: configure and test Google's certified CMP / consent messaging for the audience and regions served, including EEA, UK and Switzerland requirements where applicable. A browser DNT/GPC check or a generic consent banner is not a replacement for the required certified CMP.
4. CSP deployment: deploy the Cloudflare Pages middleware in cloudflare/functions/_middleware.js. It adds a fresh nonce to all script tags on /news.html, sets the complete page-specific copy of Vivid's CSP with nonce and strict-dynamic on script-src (the current _headers CSP line exceeds Cloudflare Pages' 2,000-character line limit), and disables caching of nonce-bearing HTML. Verify the deployed response header and every script tag before enabling the ad switch.
5. Policy and content review: verify the Newsroom content, source permissions, publisher links and third-party material remain compliant. Do not add AdSense to pages containing framed playback, adult-sponsored inventory, thin/no-content states or controls that could be mistaken for ads.
6. Real-world validation: test mobile and desktop, Kids profiles, privacy opt-outs, blocked storage, slow networks, ad blockers, CSP violations and actual ad rendering. A script load is not proof of ad fill or revenue.

## Placement rationale

Newsroom is the only initial candidate because it is a dedicated editorial/browsing surface. The unit appears after the editorial feed—not above the fold, between filters, beside play controls, or inside the playback flow. It is not inserted until six story cards exist, so empty/loading states do not show a blank ad box.

## Measurement after activation

Review AdSense reports and first-party page performance weekly:
- Page RPM and earnings per thousand page views
- Viewability and fill rate
- Newsroom page engagement and bounce rate
- Core Web Vitals / LCP and layout shift
- Ad request errors and CSP violations

Only add a second placement after the first has sufficient traffic and measured performance, and only if it does not reduce content engagement or page speed.

## Official references

- AdSense Program policies: https://support.google.com/adsense/answer/48182
- Google Publisher Policies: https://support.google.com/adsense/answer/10502938
- AdSense placement best practices: https://support.google.com/adsense/answer/1282097
- AdSense viewability best practices: https://support.google.com/adsense/answer/6219980
- AdSense strict CSP integration guidance: https://support.google.com/adsense/answer/16283098
- How Google uses data on partner sites: https://policies.google.com/technologies/partner-sites
