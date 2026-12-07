# Vivid Cinema download system

## What the user sees

The download experience stays inside the existing title page. There is no separate download website or dashboard.

### Movie

1. Open a movie in Vivid.
2. Tap **Download**.
3. Vivid searches its existing release providers.
4. Choose a release and quality.
5. Tap **Download**.
6. Vivid first attempts its Gopeed server transfer when that service is configured. If it is unavailable, Vivid falls back to downloading in the visitor's browser using WebTorrent/WebRTC. The completed file is saved through the browser's default Downloads behavior.

### TV episode

1. Open a series in Vivid.
2. Tap **Download**.
3. Choose a season and one episode.
4. Search for that episode's releases.
5. Choose a release and quality, then tap **Download**.
6. Vivid uses the Gopeed server when available, or the browser's WebTorrent/WebRTC fallback when it is not. Only the selected episode is saved.

Season packs and ZIP downloads are not part of this system. There is no folder picker and visitors do not need Gopeed, CT-SaaS, TorBox, Real-Debrid, or another external account.

The browser-based fallback does not require Vivid sign-in or an external account. The optional Gopeed server path currently uses the existing Vivid sign-in. There is no additional rights-grant prompt, source allowlist, or per-download approval step.

## What happens behind the button

- Vivid's existing discovery layer searches its configured torrent providers and displays matching releases.
- The title page sends the selected magnet to Vivid's Cloudflare endpoint.
- Cloudflare verifies the existing Vivid Firebase session and passes the user's identity to Vivid's private download service.
- The private service asks Gopeed to resolve the magnet and read its file list.
- Vivid automatically chooses one movie file or the exact requested episode file. Samples and bonus clips are excluded. If an episode torrent contains multiple files and the requested episode cannot be identified, Vivid asks the user to choose another release rather than downloading a season.
- Gopeed downloads the one selected file into persistent server storage.
- The Vivid service reports progress and speed to the title modal.
- Once the file is verified, Vivid creates a short-lived delivery link and streams the file through the Vivid HTTPS endpoint. The browser handles the save normally.

## System components

| Component | Responsibility |
|---|---|
| Vivid title page | Search results, release choice, progress, cancel |
| Existing Vivid search providers | Find torrent releases and magnet links |
| Cloudflare Pages Functions | Verify Vivid sign-in and proxy service requests |
| Vivid download control plane | Task ownership, quotas, progress, cancellation, cleanup |
| PostgreSQL | Persistent task state and delivery-token hashes |
| Gopeed v2.0.0 | Actual BitTorrent transfer engine |
| Vivid file endpoint | Secure HTTPS file delivery with byte-range support |

Gopeed's API is private and its credentials never reach the browser. CT-SaaS is not run as a second visitor product or second torrent engine; Vivid implements the service lifecycle patterns it needs and uses Gopeed for transfers.

## Important implementation boundaries

- One movie or one episode file per task.
- No season packs, multi-file downloads, or ZIP archives.
- No visitor accounts on external download services.
- No extra rights-grant or source-approval workflow.
- Existing Vivid sign-in is the only visitor identity.
- Per-user task ownership, capacity limits, storage checks, and short-lived delivery links remain server-side.
- Closing the title modal does not cancel an already-created server task. The user can cancel it from the release card while the modal is open.

## Current status

The Gopeed control plane and title-page integration are implemented in the repository, but the Gopeed stack is not running in the current Cloudflare Pages deployment. A no-cost browser WebTorrent fallback is now wired into the title-page flow. The latest download CI run before the final Phase 5 polish passed with 146/146 tests, plus syntax, container-build, Gopeed-image, Compose, and Cloudflare typecheck steps. The final Phase 5 changes are being run through the same workflow. A green source-level test run does not prove a live torrent has completed successfully.

Phase 4 source-level hardening now includes dependency-aware readiness checks for PostgreSQL, Gopeed, and persistent storage, safer recovery when Gopeed is temporarily offline, and graceful HTTP/database shutdown. The new readiness and recovery tests are included in download CI. The Gopeed server route still requires a running host and Cloudflare secrets; Cloudflare Workers Containers are not included on the Free plan. The browser fallback avoids paid hosting but relies on WebRTC-compatible peers and visitor browser resources. Real transfer behavior must still be tested on the user's Android browser. See docs/phase-4-runtime-validation.md for the acceptance checklist.

Phase 5 source implementation is complete on the same feature branch. It includes the cinematic title-art header, layered Liquid Glass modal, responsive mobile sheet, release cards with quality/size/format badges, quality/file-size sorting, progress and speed presentation, cancellation/completion states, keyboard accessibility, light-theme styling, and reduced-motion/reduced-transparency fallbacks. Real-device visual QA remains an owner-side acceptance check.

The five phases are collected on one feature branch for one comprehensive pull request. Merge and deployment status is tracked separately; no production deployment is implied by CI.
