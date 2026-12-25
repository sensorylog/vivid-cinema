# Google AdSense integration — website activation

## Current implementation

- Publisher ID: ca-pub-6559393992371691
- Responsive ad unit: 9430062600
- Publisher declaration: root ads.txt
- AdSense is enabled in scripts/advertising.js for the approved Vivid website host. This activates the site's configured request path; Google account approval, inventory eligibility, regional consent requirements and actual ad fill remain controlled by Google and the publisher's account configuration. Requests are limited to the six configured placements and respect Kids-profile and privacy opt-out protections.
- The planned candidate inventory covers six browsing surfaces: Home, Discover, Collections, For You, Anime and Newsroom.
- Home waits for at least eight Top 10 titles; Discover and Collections wait for at least twelve catalogue cards; For You waits for at least six recommendations; Anime waits for at least twelve anime cards; Newsroom waits for at least six editorial stories.
- Each page has at most one AdSense slot. A maximum of three AdSense requests may be made per browser session across the site. Slots are inserted after the relevant content area, not among filters, controls or poster cards.
- Every Google unit is visibly labelled **Sponsored links** and exposed to assistive technology with the same disclosure. It must never resemble a movie/show card, navigation item or playback control.
- Watch/player, Live, downloads, Kids profiles, People, Title, Search, account, authentication and payment surfaces remain excluded.
- Newsroom never loads the adult Adsterra runtime. On any page where an AdSense placement is eligible, Vivid suppresses its native-banner, standard sponsored-display and adult-sponsored Adsterra slots to prevent stacked advertising. On eligible AdSense pages, Adsterra's overlapping standard placements are suppressed to avoid stacking providers; Adsterra inventory remains available on pages outside the six-page AdSense set.
- The unit is lazy-loaded near the viewport, responsive, limited by session frequency, and suppressed for Kids profiles, privacy opt-outs, installed/PWA and desktop-app contexts.
- The AdSense loader requires a per-response script nonce. If the nonce middleware is absent or CSP is missing, the unit removes itself and does not request Google.

## Required publisher-side checks

1. Production domain: confirm that vivid-cinema.pages.dev is the exact site approved in AdSense. The runtime intentionally rejects every other host.
2. Ghana data-protection status: the current Privacy Notice says Vivid's Data Protection Commission registration is outstanding. The publisher must confirm and address any applicable registration requirements; enabling the code does not determine legal compliance.
3. Consent platform: configure and test Google's certified CMP / consent messaging for the audience and regions served, including EEA, UK and Switzerland requirements where applicable. Do not treat the browser DNT/GPC check as a substitute for regional consent. A browser DNT/GPC check or a generic consent banner is not a replacement for the required certified CMP.
4. CSP deployment: deploy the Cloudflare Pages middleware in cloudflare/functions/_middleware.js. It adds a fresh nonce to all script tags on /home.html, /discover.html, /collection.html, /for-you.html, /anime.html and /news.html, sets the complete page-specific copy of Vivid's CSP with nonce and strict-dynamic on script-src (the current _headers CSP line exceeds Cloudflare Pages' 2,000-character line limit), and disables caching of nonce-bearing HTML. Verify deployed response headers and every script tag to support the enabled ad runtime.
5. Policy and content review: verify the content and source permissions on each eligible page, publisher links and third-party material remain compliant. Do not add AdSense to pages containing framed playback, adult-sponsored inventory, thin/no-content states or controls that could be mistaken for ads.
6. Real-world validation: test mobile and desktop, Kids profiles, privacy opt-outs, blocked storage, slow networks, ad blockers, CSP violations and actual ad rendering on every eligible page. A script load is not proof of ad fill or revenue.

## Placement rationale

The selected surfaces are high-intent browsing areas where visitors are already exploring catalogue, recommendation or editorial content. Ads appear after meaningful content has loaded, rather than above the fold or mixed into the content controls. Each placement has a content threshold to avoid blank ad containers during loading and empty states. Home uses the Top 10 shelf; the other catalogue surfaces use their rendered card grids.

## Measurement after activation

Review AdSense reports and first-party page performance weekly:
- Page RPM and earnings per thousand page views
- Viewability and fill rate by page
- Page engagement and bounce rate by page
- Core Web Vitals / LCP and layout shift
- Ad request errors and CSP violations
- Frequency and user feedback

Keep the three-request session cap until real traffic and performance data justify a change. Remove or reduce placements if they materially reduce content engagement, accessibility or page speed.

## Official references

- AdSense Program policies: https://support.google.com/adsense/answer/48182
- Google Publisher Policies: https://support.google.com/adsense/answer/10502938
- AdSense placement best practices: https://support.google.com/adsense/answer/1282097
- AdSense viewability best practices: https://support.google.com/adsense/answer/6219980
- AdSense strict CSP integration guidance: https://support.google.com/adsense/answer/16283098
- How Google uses data on partner sites: https://policies.google.com/technologies/partner-sites
