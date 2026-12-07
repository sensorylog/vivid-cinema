# Vivid Gopeed download control plane

This directory now contains a Vivid-specific persistent control plane that adapts the service patterns evaluated in CT-SaaS (account ownership, PostgreSQL task records, daily quotas, short-lived delivery tokens, expiry cleanup, and range delivery) while using Gopeed v2.0.0 as the only BitTorrent engine.

## Important implementation boundary

This is **not an unmodified CT-SaaS deployment** and it does not import CT-SaaS source code. CT-SaaS's active Go engine calls `DownloadAll()`, which violates Vivid's one-file-only requirement. The Vivid control plane implements the required service boundary and lifecycle locally, while the CT-SaaS source remains an upstream design reference. A direct CT-SaaS engine replacement is not yet integrated; license review remains required before any code is copied, linked, or distributed.

## Components

- `gopeed-client.mjs`: private Gopeed REST client, pinned against Gopeed v2.0.0 API shape.
- `download-control-plane.mjs`: task ownership, per-account daily quotas, exact single-file selection, durable task mapping, restart reconciliation, file verification, cancellation, expiry and delivery-token lifecycle.
- `control-plane-server.mjs`: private Node HTTP API backed by PostgreSQL.
- `service-identity.mjs`: short-lived HMAC identity assertions; one-time nonce enforcement is stored in PostgreSQL.
- `migrations/001_download_jobs.sql`: task, nonce and rate-limit schema.
- `Dockerfile.control-plane`: minimal control-plane container.
- `docker-compose.gopeed.yml`: persistent PostgreSQL, upstream Gopeed v2.0.0 image pinned by multi-platform digest, and the Vivid control plane; Gopeed is private and the download volume is shared at the same absolute path.
- `cloudflare/functions/api/downloads/service.js`: verifies Firebase ID tokens through Firebase Identity Toolkit and signs a short-lived service identity assertion.
- `cloudflare/functions/api/downloads/file.js`: HTTPS proxy for the short-lived file token, including HEAD and Range forwarding.

## Service contract

All task-management routes require the signed `X-Vivid-Identity` assertion. The browser never receives that assertion, the HMAC secret, the Gopeed API token, or the Gopeed API URL.

- `POST /v2/resolve` — resolve magnet metadata and return video-file choices.
- `POST /v2/downloads` — re-resolve the magnet, validate one video-file index, create a Gopeed task with `opts.selectFiles: [index]` and a per-job output directory.
- `GET /v2/downloads/:id` — return only the authenticated owner's task status.
- `POST /v2/downloads/:id/cancel` — cancel and remove the task after Gopeed confirms deletion.
- `POST /v2/downloads/:id/token` — issue a ten-minute token only after the completed file passes path and exact-size verification.
- `GET|HEAD /v2/file/:token` — serve the completed file with Content-Length, Content-Disposition, Accept-Ranges, 206 and 416 handling.

The Cloudflare endpoints are `POST /api/downloads/service` and `GET|HEAD /api/downloads/file?token=...`. The existing title-page modal calls these same-origin Pages Functions; the browser does not call the Oracle host directly. The file proxy sets no-store headers; the delivery token is a bearer secret and should not be logged or shared.

## Security and resource rules

- Firebase Identity Toolkit must validate the visitor's Firebase ID token before the edge signs the service assertion.
- Assertions expire after 60 seconds and each nonce is accepted once.
- The service enforces one movie and three episodes per account per UTC day by default, plus a hard aggregate ceiling of four jobs per account per UTC day and a maximum of two active tasks per account. The Gopeed worker is configured for at most three running tasks globally. Any magnet that passes the service's format, metadata, file-selection, size, quota, and storage checks can be submitted; no separate rights-grant token or source allowlist is required. Disk capacity is checked transactionally before Gopeed starts a transfer. The service reserves only the remaining expected bytes for active transfers; completed files already reduce the filesystem's reported free space until cleanup. A configurable free-space safety margin is retained. The Oracle profile uses a 10 GB reserve. Transfers have a 48-hour maximum lifetime; the six-hour file-retention window starts only after the selected file is verified. The movie/episode split is supplied by the title-page caller; the aggregate ceiling still caps total accepted jobs if a caller mislabels a title. API limits are 12 resolves, 4 task creations, 60 status checks, and 10 cancel/token requests per account per minute; counters are stored in PostgreSQL.
- Exactly one file index is accepted. No all-files fallback and no ZIP path exists in this control plane.
- The selected file is constrained to a private per-job output directory. Delivery requires the resolved file to remain under that directory and match the expected byte size.
- The service reserves expected file bytes under a PostgreSQL advisory lock before task creation, checks real free disk space, and keeps a 1 GB safety margin by default.
- Gopeed must be reachable only on the private container network. Its API token is server-side only.
- Gopeed's own `/fs` endpoints are not used for visitor delivery.
- Failed task deletion does not trigger immediate directory removal while Gopeed may still be writing.
- Expired tasks are removed only after Gopeed confirms task deletion.
- Delivery tokens are stored as SHA-256 hashes and are invalidated on cancellation/expiry.

## Runtime configuration

Control-plane container:

- `DATABASE_URL`: PostgreSQL connection string.
- `GOPEED_API_URL`: private Gopeed API base URL, e.g. `http://gopeed:9999`.
- `GOPEED_API_TOKEN`: Gopeed API token.
- `VIVID_DOWNLOAD_IDENTITY_SECRET`: shared HMAC secret of at least 32 characters.
- `DOWNLOAD_STORAGE_ROOT`: absolute path shared with Gopeed, default `/app/Downloads/vivid`.
- `MAX_MOVIES_PER_DAY`: default `1`.
- `MAX_EPISODES_PER_DAY`: default `3`.
- `MAX_DOWNLOADS_PER_DAY`: aggregate ceiling, default `4`.
- `MAX_ACTIVE_DOWNLOADS_PER_USER`: per-account concurrent task ceiling, default `2`.
- `MAX_ACTIVE_DOWNLOADS_GLOBAL`: global active task ceiling, default `3`.
- `MAX_TASK_HOURS`: transfer timeout, default `48`.
- `DOWNLOAD_RETENTION_HOURS`: default `6`.

Cloudflare Pages secrets:

- `FIREBASE_WEB_API_KEY` (or `FIREBASE_API_KEY`): Firebase project's Web API key for Identity Toolkit ID-token verification.
- `VIVID_DOWNLOAD_CONTROL_URL`: HTTPS URL of the private control-plane ingress.
- `VIVID_DOWNLOAD_IDENTITY_SECRET`: the same HMAC secret as the control-plane container.

The control-plane container also supports `DATABASE_SSL=true` for PostgreSQL TLS.

The Compose stack uses the upstream Gopeed v2.0.0 Docker image (`liwei2633/gopeed`) pinned by digest. Its TCP API is bound only to the private container network. The Compose override runs the binary as UID/GID 1000 directly, bypassing the image entrypoint's recursive ownership pass; a small one-shot init service fixes only the shared volume directory ownership. Gopeed API tokens require a web username and password as well as the API token; the Compose stack passes all three at startup. Its download directory is restricted to the shared absolute path `/app/Downloads/vivid`. The Gopeed and control-plane containers must mount the same persistent volume at that exact path and use compatible file ownership/permissions. Do not publish Gopeed port 9999 publicly.

The generic stack can be built from `services/download-bridge` using `docker-compose.gopeed.yml`. The Oracle profile layers `docker-compose.oracle.yml` over it and adds Caddy as the only public HTTPS ingress; see `docs/oracle-download-deployment.md`. Supply `POSTGRES_PASSWORD`, `GOPEED_USERNAME`, `GOPEED_PASSWORD`, `GOPEED_API_TOKEN`, and `VIVID_DOWNLOAD_IDENTITY_SECRET` through the deployment environment. Use a URL-safe PostgreSQL password in the generated connection string. The base Compose file intentionally publishes no database, Gopeed API, or control-plane host port. In the Oracle profile, Caddy publishes only TCP 80/443 and forwards `/v2/*` to the private control plane. Keep Gopeed inaccessible from the public internet.

PostgreSQL, Gopeed's own task storage, and the download volume all require durable persistent storage. The hosting provider must permit lawful BitTorrent traffic over outbound TCP/UDP and meet the project's no-payment-method requirement before production can be approved.

## Verification status

Source and test coverage currently include:
- Gopeed API response handling and API-token header.
- Exact one-index selection and read-after-create selection verification.
- Per-task output path verification.
- Rejection of invalid indexes and path traversal.
- Deletion attempt when Gopeed does not confirm the selected file.
- HMAC identity signature, expiry, tamper and wrong-secret checks.

Not yet verified:
- Live Firebase token verification from the deployed Cloudflare environment.
- Live Gopeed v2.0.0 task creation and selected-file behavior against a real torrent.
- Actual output path semantics and file verification on the target Docker volume.
- PostgreSQL migration and restart recovery against a running database/Gopeed pair.
- Real HEAD/Range/206/416 delivery against the deployed HTTPS ingress.
- A qualifying no-card host and its acceptable-use policy.

Do not enable production traffic or claim that a real torrent download succeeds until those runtime gates pass.
