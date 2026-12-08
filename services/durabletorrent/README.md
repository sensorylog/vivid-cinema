# Vivid DurableTorrent transfer service

This directory contains a Cloudflare Worker + SQLite Durable Object BitTorrent proof of concept for the Vivid Cinema **website**. It is not used by the Android app.

## Current status — do not deploy this legacy Worker yet

The transfer engine currently uses Cloudflare R2 for torrent metadata, verified-piece staging, final output assembly, and range delivery. R2 onboarding requires a billing/subscription checkout in the Cloudflare account. That conflicts with Vivid's confirmed no-card requirement.

**The R2-backed Worker is not the approved production download path.** Its deployment workflow has been removed from this branch so it cannot accidentally provision an R2 bucket. Do not run `wrangler deploy`, configure Pages secrets for this Worker, or enable the old R2 route.

Phase 1 adds and tests an isolated SQLite piece-store adapter and documents the Cloudflare Free architecture. The adapter is not yet connected to the live transfer lifecycle. Passing its unit tests does not mean that downloads now work through SQLite.

## Phase 1 scope

- Website only; no Android changes.
- Visitors can inspect and start downloads without a Vivid account. Sign-in remains optional.
- No daily movie/episode limits yet; those are a later product decision.
- No paid VPS, paid API, R2, Workers Paid, card entry, or surprise billing.
- No automatic deployment. A production deployment must be explicitly approved after the no-R2 integration is complete and tested.

## Existing BitTorrent implementation

The existing service already contains a server-side BitTorrent subset:

- HTTP/HTTPS tracker announces and IPv4 peer discovery.
- Outbound TCP peer connections using Cloudflare's `cloudflare:sockets` API.
- BEP 9 metadata exchange.
- Piece requests, SHA-1 verification, retries, and Durable Object alarms.
- SQLite task state and resumable transfer scheduling.

It does not implement DHT, UDP trackers, uTP, PEX, MSE/PE, IPv6 compact peers, web seeds, or seeding/upload. A magnet must provide a reachable HTTP(S) tracker (or one must be supplied separately). This is not a complete native-client replacement, and not every magnet will work.

## SQLite replacement direction

The Phase 1 `SqlitePieceStore` prototype stores individual verified-piece payloads in SQLite BLOB rows, enforces a configurable byte budget, and supports defensive reads, replacement, deletion, and byte accounting.

The next phase must integrate this adapter into the torrent lifecycle and remove every R2 dependency from the actual Worker path, including:

- .torrent metadata persistence;
- verified-piece staging;
- final output assembly and delivery;
- HTTP Range and streaming reads;
- manifests, cleanup, expiry, and delete-all operations;
- UI/API status and storage accounting;
- deployment configuration and workflow.

A single Durable Object's SQLite database is private to that object. Per-session byte limits alone do **not** enforce the account-wide 5 GB Free allowance. The integrated design therefore needs a serialized global reservation coordinator, conservative headroom, expiry/cleanup, and explicit failure handling for quota exhaustion.

## Cloudflare Free constraints to design against

These are account-level platform limits, not a promise of unlimited free downloads:

- Workers Free: 100,000 requests/day and 10 ms CPU per ordinary Worker HTTP invocation.
- SQLite Durable Objects Free: 100,000 requests/day, 13,000 GB-seconds/day, 5 GB total SQLite stored data per account, and 100,000 SQL rows written/day.
- Durable Object request CPU: 30 seconds by default.
- SQLite SQL BLOB/table-row maximum: 8 MB.
- Simultaneous outgoing connection attempts: six per Worker invocation.

The storage coordinator must reserve well below the account maximum (initial design target: 4,000,000,000 bytes total, including coordinator and other Vivid Durable Object storage). Actual account usage must be checked before enabling the service. Free-tier operations can fail when daily limits are exhausted; there is no hidden fallback to paid usage on the Free plan.

Official references:
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
- [SQLite-backed Durable Object Storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
- [TCP sockets](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/)
- [R2 onboarding](https://developers.cloudflare.com/r2/get-started/)

## Local checks

From this directory:

```bash
npm install
npm run typecheck
npm run test:sqlite-store
```

These checks validate TypeScript and the isolated SQLite adapter tests. They do not prove a live Cloudflare deployment or a complete torrent transfer.

## Production readiness gate

Do not call the website download system production-ready until the R2-free integration has passed a real Cloudflare Free test deployment and a complete authorized test torrent, including anonymous Pages requests, pause/resume, restart recovery, Range delivery, quota exhaustion, cleanup, and unsupported-tracker error handling.

Only download material you have permission to access. This service does not seed or upload pieces.
