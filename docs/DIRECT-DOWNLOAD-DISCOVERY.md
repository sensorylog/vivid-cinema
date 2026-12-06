# Direct-download discovery

The website download search supports two result types: torrent releases and direct-file results.

## Direct sources

- Wikimedia Commons: only video files with machine-readable CC0, Public Domain, CC BY, or CC BY-SA licences are shown. Non-commercial, no-derivatives, and unknown licences are excluded. Creator credit and licence are retained.
- Library of Congress: only video resources with explicit public-domain or no-known-restrictions wording are eligible. Records and individual files marked access-restricted, download-restricted, or rights-restricted are excluded.
- NASA Image and Video Library: only MP4 assets with no third-party copyright marker in the catalogue record are eligible. NASA media usage guidance and attribution are retained.
- DVIDS: optional source activated by the Cloudflare Pages secret \`DVIDS_API_KEY\`. It searches video assets and exposes their actual MP4 variants, including sizes and resolutions. The source page and creator credit are retained. Configure \`DVIDS_API_ORIGIN\` to the exact HTTPS origin associated with the API key (default: \`https://vivid-cinema.pages.dev\`). DVIDS requires API registration; its API terms permit commercial use of media accessible through the API, while copyright exceptions and source attribution still apply.

The Internet Archive is intentionally not integrated. General web search results are not treated as downloadable files: a web page is not proof that a file is available or that redistribution is authorized.

## Delivery

Direct files are streamed through the same-origin download route. It only accepts HTTPS media paths on the source-host allowlist, forwards HTTP Range requests, and sets attachment, no-store, and nosniff headers. It does not cache or store media.

## Expected coverage

These catalogues can provide legitimate archival footage, educational films, documentaries, government public-media video, and openly licensed videos. They are not a universal source for recent commercial films or television episodes. Those titles require an authorized distributor or rights-holder feed.
