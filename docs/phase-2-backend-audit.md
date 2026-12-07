# Phase 2 — backend audit and implementation gates

**Branch:** `feat/vivid-gopeed-ctsaas-download`  
**Status:** Phase 2 in progress. This report records source-level findings; it does not claim a working torrent transfer or production deployment.

## 1. Confirmed Vivid integration points

- The current title-page experience is in `scripts/title.js`; it calls the browser download provider and existing search/release-selection modules.
- The Cloudflare Pages bridge endpoint is `cloudflare/functions/api/downloads/bridge.js`.
- The optional Node transfer service is `services/download-bridge/server.mjs`.
- The bridge service currently runs WebTorrent directly, stores active torrent objects in process memory, creates temporary directories under the OS temp directory, and removes idle torrent data. It is not a durable task/control-plane implementation.
- The bridge currently accepts multiple selected file indexes and can ZIP multiple files. That behavior conflicts with the approved Vivid product contract (exactly one selected movie or episode; no ZIP or season-pack path).

## 2. Vivid authentication finding — must be corrected

The current Cloudflare bridge route checks same-origin requests and applies IP-based rate limits, then forwards requests using a server-side bridge bearer token. It does not verify a Firebase ID token or establish the Vivid account owner.

An origin check is not user authentication. IP rate limits are not account quotas. The new backend path must not use the existing bridge route as its user-authentication boundary.

Required boundary:
1. Authenticate the visitor with the existing Vivid Firebase identity.
2. Verify the Firebase ID token server-side (the Vivid Vercel API already uses Firebase Admin `verifyIdToken(token, true)`).
3. Derive the user ID from verified claims; never trust a browser-supplied user ID.
4. Forward a short-lived, signed service identity assertion to the private download control plane.
5. Enforce task ownership and quotas in the control plane, not only at the edge.

The public browser must never receive the Gopeed API token or CT-SaaS service credential.

## 3. CT-SaaS source audit

The active SaaS backend entry point is `backend/cmd/server/main.go`. The root `main.go` starts the older `jpillora/cloud-torrent/server` application and is not the active SaaS API entry point described by the README.

The active backend initializes PostgreSQL, the torrent engine, handlers, and routes. The torrent API handler is `backend/internal/handlers/torrent.go`; it accepts a magnet and invokes `engine.AddMagnet(...)`.

The active engine is `backend/internal/torrent/engine.go`. Its `AddMagnet` path waits for torrent metadata and then calls `t.DownloadAll()`. The .torrent upload path also calls `DownloadAll()` immediately. The handler request does not currently carry an exact selected-file identity into the engine.

Consequences:
- Do not deploy CT-SaaS unchanged for Vivid.
- Do not point Vivid at its public visitor login, JWT account system, subscription billing, or frontend.
- The engine boundary must be replaced/adapted so CT-SaaS task lifecycle and persistence can drive Gopeed, with one validated file index only.
- The separate legacy `engine/` directory is not the active backend engine imported by `backend/cmd/server/main.go`.

## 4. Gopeed API contract confirmed from upstream

The documented API exposes (implementation target pinned for this phase: Gopeed `v2.0.0`):
- `POST /api/v1/resolve` with `X-Api-Token` to resolve a request and return resource metadata, including file names and sizes.
- `POST /api/v1/tasks` with a resolved ID (`rid`) and optional task options.
- `GET /api/v1/tasks/:id` to inspect task state and metadata.
- Task metadata includes `meta.opts.selectFiles` and the resolved resource file list.
- The Gopeed `v2.0.0` source includes `CreateWithOptions`, selected-file validation, `selectFiles` persistence, and tests including `TestCreateResolvedTaskUsesSubmittedOptions` and `TestCreateResolvedFileSelection`. Its REST result success code is `0`. This is strong source-level confirmation, but it is not a live Vivid-to-Gopeed integration or real torrent test.

Implementation invariant:
- Resolve the magnet on the private service.
- Validate the chosen index against that resolution's file array.
- Create the task with exactly `selectFiles: [index]`.
- Reject empty, duplicate, negative, out-of-range, or multiple indexes.
- Read back the created task and confirm the stored selection is exactly the requested one before treating the task as accepted.
- Never fall back to an all-files task.

## 5. Hosting gate — still unresolved

The transfer service needs persistent compute, durable storage, ordinary outbound BitTorrent TCP/UDP connectivity, and enough disk and bandwidth to hold completed files while Vivid serves them over HTTPS.

A current no-card VPS candidate advertises only 0.5 vCPU, 512 MB RAM, 1 GB swap, and 5 GB storage. That is not a credible host for the CT-SaaS backend, Gopeed, a database, and useful download retention. Other no-card VPS offers found in the audit have not been verified for their acceptable-use terms, BitTorrent networking, persistent storage guarantees, or stable capacity.

**No hosting provider is approved.** Do not deploy, enable production traffic, or ask the user to add a payment method. A provider is acceptable only after its terms and actual network/storage capabilities are verified for the lawful intended workload.

## 6. Phase 2 implementation sequence

1. Add a Vivid-specific private service identity contract and authenticated internal API boundary.
2. Replace CT-SaaS's active torrent engine integration with a Gopeed REST adapter; keep CT-SaaS persistence, task lifecycle, quotas, and cleanup concepts, but do not expose its visitor account system.
3. Add strict one-file selection validation and read-after-create verification.
4. Persist the Vivid-task-to-Gopeed-task mapping and reconcile it after restarts.
5. Keep Gopeed private; do not use its UI or filesystem routes as Vivid's public delivery API.
6. Add tests for authentication rejection, ownership isolation, invalid/multiple file indexes, Gopeed API errors, restart reconciliation, quota enforcement, and idempotent cleanup.
7. Keep actual torrent-swarm and durable-host acceptance tests as explicit gates; mocks alone do not prove downloads work.

## 7. Current Phase 2 exit status

- [x] Confirm Vivid bridge and title-page integration points.
- [x] Confirm Vivid's existing Firebase server-side verification pattern.
- [x] Identify the missing visitor-authentication check in the current bridge edge route.
- [x] Confirm CT-SaaS active backend entry point and the `DownloadAll()` behavior.
- [x] Confirm Gopeed resolve/create/task APIs and selected-file option support at source level.
- [x] Add a Firebase Identity Toolkit verification proxy and short-lived HMAC identity assertions at the Cloudflare edge (source implementation; deployed Firebase verification still untested).
- [x] Add a private Gopeed REST adapter with exact one-file selection, per-job output path, and read-after-create metadata verification.
- [x] Add PostgreSQL task ownership, per-account quotas/rate limits, one-time identity nonces, delivery-token hashing, cancellation, expiry cleanup, and restart reconciliation.
- [x] Add a private control-plane HTTP service and a dedicated container build.
- [x] Add a fail-closed one-time rights grant bound to user, title, media type, torrent hash, file index, and server-approved source ID. No torrent source is approved by default; Phase 3 must connect a trusted rights-grant issuer.
- [x] Add HTTPS file delivery with HEAD, Content-Length, Content-Disposition, single byte ranges, 206 and 416 behavior.
- [x] Add focused Gopeed client, identity assertion, and byte-range tests to the repository CI workflow.
- [x] Formally replace the upstream CT-SaaS torrent engine with the Vivid-owned Gopeed REST adapter while retaining CT-SaaS service-level patterns (ownership, quotas, token lifecycle, persistence and cleanup). The upstream CT-SaaS code is not vendored or run because its active engine calls `DownloadAll()` and cannot guarantee the required single-file behavior.
- [x] Execute the repository CI workflow on the latest backend code: run `47888941985` completed successfully on commit `c248310d5b254b6458cc99597ed7457432c9a05c`; syntax checks, both container builds, pinned Gopeed image pull/CLI check, Compose validation, Cloudflare typecheck, and all 141 regression tests passed.

**Phase 2 completed (2026-12-07):** the Vivid-owned control plane, private Gopeed v2.0.0 adapter, durable task mapping/recovery, exact single-file selection, quotas, cleanup, signed rights gate, authenticated service boundary, and HTTPS file delivery are implemented and CI-verified. The upstream CT-SaaS engine is formally replaced by the Vivid-specific service layer because its active engine downloads all files.

**Deferred gates (not Phase 2 code blockers):**
- Phase 3: implement the trusted rights-grant issuer and connect it only to content sources Vivid is authorized to download and store. The source allowlist intentionally defaults to empty, so transfers remain disabled until this is configured.
- Phase 4: run an actual authorized single-file torrent against Gopeed v2.0.0; verify PostgreSQL recovery, shared-volume paths and byte-range delivery against running containers; qualify a persistent no-card host whose terms permit the lawful workload.

No PR has been opened, and no merge or deployment has been performed.
