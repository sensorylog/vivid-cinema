# Vivid Cinema — Gopeed + CT-SaaS download architecture

**Status:** Phases 1–3 complete at source/CI level; Phase 4 runtime validation remains. Source changes are not deployed, and no live torrent transfer has yet been verified.
**Scope:** Movie downloads and individual TV-episode downloads only. Season packs, ZIP packaging, and visitor-owned third-party accounts are out of scope.
**Delivery model:** One comprehensive pull request containing all four implementation phases, developed behind phase-by-phase approval gates.

## 1. Product requirements

1. Visitors use their existing Vivid account; they never register with Gopeed or CT-SaaS.
2. The existing title-page modal remains the only download UI.
3. Movies resolve to one selected movie file. TV downloads resolve to one selected episode file.
4. A selection must never silently expand to all files in a torrent.
5. Vivid owns authentication, quotas, task ownership, user-facing status, temporary delivery tokens, and cleanup policy.
6. Gopeed is the only BitTorrent transfer engine in the new path.
7. CT-SaaS supplies the service/backend foundation and lifecycle patterns, but its independent visitor frontend, login, subscription billing, and torrent engine are not exposed or used as a second transfer engine.
8. No deployment, merge, or production traffic shift occurs until the user explicitly approves it.
9. Torrent source selection is controlled by Vivid's configured discovery providers; public availability does not itself establish rights to download or redistribute content.

## 2. Component responsibilities

### Vivid website and Cloudflare edge

- Keep the existing title-page search and movie/season/episode selection.
- Authenticate the Vivid session before any task is created or inspected.
- Pass a server-verified Vivid user identity to the private CT-SaaS service.
- Never expose Gopeed API tokens, CT-SaaS service credentials, storage paths, or internal task IDs as authorization.
- Keep existing download functionality available as a rollback path until the replacement passes acceptance tests.

### CT-SaaS-derived service backend

Use the CT-SaaS Go backend and service concepts as the Vivid download control plane:

- Own the authoritative task record and user ownership.
- Enforce per-user quotas, active-task limits, selected-file limits, size limits, and retention.
- Store a mapping from a Vivid task ID to the Gopeed task ID and selected file identity.
- Translate Gopeed states into a small stable Vivid state machine.
- Issue random, short-lived, single-purpose delivery tokens after an authorized file is ready.
- Verify ownership and token expiry on every status, cancel, and delivery request.
- Clean up expired files and corresponding Gopeed tasks.
- Do not use CT-SaaS's independent JWT visitor accounts or subscription tiers as Vivid's user system.

### Gopeed

- Run as a private, persistent service on the same trusted network as the CT-SaaS backend.
- Receive magnet/torrent requests only from the service backend.
- Resolve metadata and expose file metadata for selection.
- Download only the one selected file index for a movie or episode.
- Persist its task state and download data on durable storage.
- Provide task state/progress to the service backend through its authenticated REST API.
- Never be directly reachable from the public browser.

## 3. Proposed request lifecycle

1. The browser submits the selected release and media identity to a Vivid authenticated endpoint.
2. Vivid verifies the session and forwards a server-authenticated user identity to CT-SaaS. The browser cannot choose or spoof the effective user ID.
3. CT-SaaS validates the request, checks quotas and idempotency, and creates a Vivid task record.
4. CT-SaaS asks Gopeed to resolve the magnet and fetch torrent metadata.
5. The service validates the returned file list and requires exactly one explicit file selection. It rejects empty, invalid, ambiguous, or out-of-range indexes.
6. CT-SaaS creates the Gopeed task using the selected file only. The exact Gopeed request/options shape must be confirmed with integration tests against the pinned Gopeed release before coding against it.
7. CT-SaaS records the Gopeed task ID and returns a Vivid task ID to the browser.
8. The browser polls the Vivid task-status endpoint. CT-SaaS obtains status from Gopeed and returns only safe, user-facing fields.
9. When the selected file is complete and validated, CT-SaaS marks the task ready and issues a short-lived download token.
10. The browser follows a Vivid HTTPS delivery URL. The Vivid delivery service authorizes the token and streams the selected file from the private shared storage volume.
11. Expiry or user cancellation revokes the token, deletes the file/task according to retention policy, and releases quota reservations.

## 4. Internal service contract (proposed)

These are Vivid-owned routes, not claims about existing CT-SaaS or Gopeed endpoints. Exact route names may be adjusted to match the existing backend after its Phase 2 implementation audit.

| Method | Internal route | Purpose |
|---|---|---|
| POST | `/internal/v1/downloads` | Create a task for one selected magnet and media item |
| GET | `/internal/v1/downloads/:id` | Return owner-scoped status and progress |
| POST | `/internal/v1/downloads/:id/cancel` | Cancel an owned task |
| POST | `/internal/v1/downloads/:id/token` | Issue/reissue a short-lived delivery token when ready |
| GET | `/download/:token` | Validate token and stream the authorized file |
| GET | `/internal/v1/health` | Private dependency/readiness check |

### Create request (conceptual)

```json
{
  "media": {
    "type": "movie",
    "id": "vivid-media-id",
    "title": "Example title"
  },
  "release": {
    "magnet": "magnet:?xt=urn:btih:...",
    "fileIndex": 0,
    "expectedFileName": "Example.Title.1080p.mkv",
    "expectedSize": 123456789
  },
  "idempotencyKey": "client-generated-unique-value"
}
```

For TV, `media.type` is `episode` and includes the Vivid series ID, season number, and episode number. The selected release still identifies exactly one torrent file.

The authenticated user ID is derived by the server and is deliberately absent from the browser-controlled request body.

### Task state model

- `queued`: accepted and waiting for engine capacity
- `resolving`: obtaining torrent metadata
- `downloading`: selected file is transferring
- `verifying`: engine reports completion; file existence, size and integrity are checked
- `ready`: file can be delivered
- `failed`: terminal error with a safe user-facing reason
- `cancelled`: cancelled by the owner or system
- `expired`: retention window ended and delivery authorization is revoked

Progress fields should include selected file name, selected file size, downloaded bytes, percentage, speed, and a safe error code. Do not return raw magnet trackers, internal file paths, service credentials, or Gopeed internals to the browser.

## 5. File selection and safety invariants

- Exactly one file index is accepted for each movie/episode job.
- Validate the index against the metadata response for that same resolved torrent; never trust a browser-supplied index by itself.
- Verify expected filename/size against the selected metadata and apply media-type and maximum-size policy.
- Reject directory traversal, absolute paths, symlinks escaping the download root, and paths outside the configured storage volume.
- Do not select every video file as a fallback.
- Do not create ZIP archives or multi-file season jobs.
- Re-resolve or invalidate stale metadata if the magnet changes.
- Deduplicate by owner + torrent infohash + selected file identity, without allowing one user's task to expose another user's task or token.

## 6. Storage and HTTPS delivery decision

Gopeed and the CT-SaaS service should share a private persistent filesystem volume (or another storage adapter proven to support the same semantics). The browser must not access that volume directly.

The Vivid delivery handler should stream from the private file path and implement:
- `Content-Disposition: attachment` with a sanitized filename
- `Content-Type: application/octet-stream` unless a verified safe media type is available
- `Content-Length`
- `HEAD`
- single and suffix byte-range requests (`206`, `Content-Range`, `Accept-Ranges`)
- correct `416` handling for invalid ranges
- no-store caching and nosniff headers
- disconnect cancellation and bounded concurrent streams

Do not rely on Gopeed's private UI/file-serving routes as a public delivery contract. The service adapter should serve from the shared volume or a separately verified supported file API. Range behavior must be covered by integration tests before claiming resumable downloads.

## 7. Security and operational boundaries

- Gopeed API and CT-SaaS internal API are private-network-only.
- Use separate high-entropy service credentials, rotate them, and keep them only in server-side secrets.
- Vivid's edge authenticates the visitor; backend-to-backend identity assertions are signed or mutually authenticated and short-lived.
- Enforce owner checks for every task operation and delivery token.
- Tokens are random, stored hashed, short-lived, revocable, and scoped to one file/task.
- Apply request rate limits, per-user quotas, active job caps, global concurrency caps, maximum file size, disk watermarks, and bandwidth monitoring.
- Validate magnets and reject unsupported schemes; do not accept arbitrary user-supplied fetch URLs that could create SSRF.
- Avoid logging full magnets, tokens, credentials, or private filesystem paths.
- Cleanup must be idempotent and must not delete a file while an authorized stream is active.
- Add health checks for the API, database, Gopeed, writable persistent storage, and available disk capacity.
- Configure restart recovery by reconciling CT-SaaS task records against Gopeed's persisted task list.

## 8. Hosting qualification gate

No hosting provider is approved yet. Before Phase 2 implementation is considered deployable, the candidate must be verified for all of the following:

- Persistent Docker/container process (no scale-to-zero for the torrent worker).
- Durable storage with enough capacity for concurrent files and temporary overhead.
- Outbound TCP and UDP suitable for BitTorrent peer discovery and transfer; inbound listening support is desirable and must be documented.
- Sufficient CPU, RAM, disk I/O, and sustained outbound bandwidth.
- Public HTTPS ingress for Vivid's delivery endpoint, while Gopeed and internal CT-SaaS APIs remain private.
- Provider acceptable-use terms explicitly permit the intended lawful BitTorrent workload.
- No mandatory payment method or billing activation, per the current project constraint; if no qualifying option exists, report the blocker rather than silently switching to a paid service.

Cloudflare Pages/Workers alone are not the Gopeed host. The previous R2 activation failure remains a hard constraint; this design does not depend on R2.

## 9. Licensing and provenance gate

- CT-SaaS is AGPL-3.0; Gopeed is GPL-3.0. Before combining, modifying, distributing, or offering a modified network service, review the exact license texts and obligations for the intended deployment and distribution model.
- Prefer clean service/API integration over copying source files between projects.
- Keep notices, source links, and required corresponding source availability in the eventual PR/release process.
- Obtain legal review if needed; this document is an engineering plan, not legal advice.
- Torrent discovery results are metadata returned by Vivid's configured search providers. The runtime does not require a separate rights-grant issuer or source-approval list.

## 10. Phase gates and one-PR delivery

### Phase 1 — Foundation (this document)
- [x] Define component responsibilities and request lifecycle.
- [x] Define proposed internal service contract and state model.
- [x] Lock one-file selection and exclude season packs/ZIP.
- [x] Define storage, delivery, security, hosting, and licensing gates.
- [ ] Confirm exact existing Vivid authentication integration point during Phase 2 preflight.
- [ ] Pin exact Gopeed version and verify selective-file API options in a live integration test.
- [ ] Verify CT-SaaS active engine entrypoint and isolate the DownloadAll behavior for replacement.

### Phase 2 — Backend
Implement the CT-SaaS service adapter, Gopeed client, persistent task mapping, exact single-file selection, quota enforcement, and cleanup.

### Phase 3 — Vivid website
Connect the existing title modal to the service API and add status/progress plus browser delivery without introducing a separate dashboard. The intended user journey is: open a movie or series title, choose a season and one episode when applicable, search available releases, choose a release/quality, tap Download, and let the Gopeed-backed service transfer the selected file before Vivid hands it to the browser as a normal attachment. There is no separate rights-grant prompt, source allowlist, visitor Gopeed account, folder picker, season-pack download, ZIP, or separate download dashboard.

### Phase 4 — Validation and hardening
Run automated tests and a real single-file torrent integration test using a test payload suitable for the intended use; verify single-file behavior, restart recovery, range delivery, account isolation, quotas, cleanup, and rollback.

All phases are to be accumulated on one feature branch and submitted as one comprehensive PR only after all four phases are complete and the user has approved each phase. Do not merge or deploy without separate explicit approval.

## 11. Phase 1 exit criteria

Phase 1 is considered complete when the architecture and constraints are documented and the following non-negotiable decisions are accepted:
- Gopeed is the only transfer engine.
- CT-SaaS is the Vivid control-plane foundation, not a second public product.
- Vivid identity remains authoritative.
- One selected file per job; no season packs or ZIP.
- Private shared persistent storage plus Vivid-owned HTTPS delivery.
- Hosting and licensing are explicit gates, not assumptions.

This document satisfies the Phase 1 documentation deliverable. The remaining checkboxes are Phase 2 implementation preflight items, not reasons to silently start Phase 2.


## 12. Phase 2 implementation refinement (2026-12-07)

The source audit changed one implementation detail to avoid using an upstream engine that violates the single-file contract:

- CT-SaaS's active backend engine calls `DownloadAll()` when it adds a torrent. The upstream CT-SaaS backend is therefore not deployed unchanged and its Go engine has not been modified or vendored into Vivid.
- Vivid now has a dedicated PostgreSQL-backed control-plane implementation that adapts the relevant CT-SaaS service patterns (task ownership, quotas, token lifecycle, cleanup, and task persistence) while calling Gopeed through its private REST API. This is an explicit Vivid-side adaptation, not a claim that upstream CT-SaaS source is running.
- Gopeed is pinned to v2.0.0 source commit `6f8cb78d404b39256afea22bf7981b58b92587cb`. Its REST API supports resolve, create with `opts.selectFiles`, task retrieval and deletion. Its BT fetcher uses the submitted selection to set per-file priorities and removes unselected files after completion.
- The upstream Gopeed v2.0.0 container is pinned by digest, runs as a non-root process on the private container network, and shares a persistent download volume with the Vivid control plane. Gopeed's API remains private; visitor delivery uses Vivid's own token-gated HTTPS endpoint.
- The Cloudflare edge verifies Firebase ID tokens through Identity Toolkit and signs one-time, short-lived HMAC identity assertions. The Node service verifies and consumes each assertion nonce.
- The backend now includes per-account daily quotas (one movie, three episodes, four total by default), two active jobs per account, three Gopeed jobs globally, API rate limits, a 50 GB per-file ceiling, disk headroom checks, a two-stream delivery cap, task recovery, and expiry cleanup. The former one-time rights-grant requirement and source allowlist have been removed. Task creation relies on Vivid account identity plus the backend's magnet, exact-file, quota, size, storage, and ownership checks.
- The edge file proxy and private service implement HEAD and single byte-range semantics; source-level regression tests were added.

**Verification boundary:** these are committed source changes, not a deployed or live-tested service. GitHub Actions run `47888941985` passed on commit `c248310d5b254b6458cc99597ed7457432c9a05c`: both container builds, pinned Gopeed image pull and CLI check, Compose validation, Cloudflare typecheck, and all 141 regression tests passed. No real torrent has been downloaded through this Vivid integration. Shared-volume path behavior, Postgres restart recovery, Firebase edge verification, range delivery, and actual torrent transfer still require a live host test. No hosting provider has passed the no-payment-method and lawful BitTorrent AUP gate.

Phases 2 and 3 are complete at source/CI level. Phase 4 must validate the service against a real host; source selection is not blocked by a separate rights-grant mechanism. Phase 4 must run a real authorized torrent against Gopeed v2.0.0, verify the exact selected file, database recovery and HTTP range delivery against live containers, and qualify a persistent no-card host. No live transfer or deployment has been verified.


## 13. Phase 3 website integration (2026-12-07)

The title-page modal remains the only download interface. The browser release search remains in Vivid's existing discovery layer; selecting a torrent release now hands its magnet to the authenticated Vivid download endpoint instead of starting a browser WebTorrent/WebRTC transfer.

1. Firebase's existing signed-in Vivid user supplies its ID token to `POST /api/downloads/service`.
2. Cloudflare verifies that token and signs the internal service identity assertion; the browser never receives Gopeed credentials.
3. Vivid resolves the selected magnet through Gopeed and receives the exact torrent file list.
4. Vivid automatically selects one movie file or the requested episode file. Movie selection excludes samples/bonus clips and chooses the largest remaining video. Episode selection matches season/episode coordinates; ambiguous multi-episode torrents are rejected so the user can choose another release.
5. Vivid creates one Gopeed task with exactly one selected file, then polls the task status and displays percentage/speed in the title modal.
6. When the file is verified and ready, Vivid requests a short-lived delivery token and starts a normal browser attachment download from `/api/downloads/file`. No folder picker or external account is required.
7. The user can cancel the active task from the same release card. Closing the modal does not cancel a task already running on the backend.

The TV picker exposes individual episodes only; the former complete-season search button is removed. Direct-download entries from Vivid's existing curated direct-file provider continue to use the existing direct-file path. The new Gopeed path is the primary torrent transfer path for the website.

**Phase 3 verification:** title-page integration and regression tests are complete. GitHub Actions run `47893497212` passed on commit `5cbc586957022a5143486a4a0e06a236ae8484ad`: 142 tests passed, zero failed; syntax checks, both container builds, pinned Gopeed image verification, Compose validation, and Cloudflare typecheck also passed. This is source/CI verification only; it does not prove that the configured host is reachable, that a live torrent transfers, or that the browser saves the final file. Those remain Phase 4 runtime checks. No PR, merge, or deployment has occurred.
