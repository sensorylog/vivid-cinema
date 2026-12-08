# Vivid Download Engine — Phase 1 Cloudflare-first audit

Status: **Phase 1 architecture audit and SQLite storage prototype**  
Scope: **Website only** (vivid-cinema.pages.dev). Android is explicitly out of scope.

## Product requirements locked for this work

- A visitor may inspect, create, monitor, resume, and fetch a download without signing into Vivid.
- Vivid sign-in remains optional. It is not a prerequisite for the anonymous transfer path.
- No daily movie/episode product quotas in this phase. Those are a later product decision.
- Infrastructure safety limits are mandatory: free-plan storage, request, connection, and abuse-protection ceilings must be enforced. These are not subscription quotas.
- No paid VPS, paid API, R2 subscription/checkout, Workers Paid plan, credit-card setup, or surprise-billing dependency.
- Keep Cloudflare Pages as the website host. Do not change playback, discovery, or Android.
- One pull request per phase. Do not merge or deploy without owner approval.

## Repository audit: what already exists

The repository already contains `services/durabletorrent`, a Cloudflare Worker + SQLite Durable Object proof of concept. A browser TCP emulator is not needed: the peer-wire protocol already runs server-side.

Existing capabilities:

- HTTP/HTTPS tracker announces and IPv4 peer discovery.
- Outbound TCP peer handshakes using Cloudflare's `cloudflare:sockets` API.
- BEP 9 metadata exchange over the peer-wire protocol.
- Piece requests, SHA-1 verification, retry handling, and alarm-driven transfer waves.
- Durable Object SQLite task state.

Existing protocol limitations:

- No DHT, UDP trackers, uTP, PEX, MSE/PE encryption, IPv6 compact peers, web seeds, or seeding/upload.
- A magnet needs a reachable HTTP(S) tracker in its metadata or supplied separately.
- This is a deliberately limited TCP/HTTP-tracker client, not a complete native-client replacement. A WebRTC-to-TCP bridge or WASM build does not create missing transports or peer discovery.

## Confirmed R2 blocker

The current Worker still uses R2 for torrent metadata, verified-piece staging, final output assembly, manifests, and range delivery. R2 onboarding in the user's Cloudflare account requires a billing/subscription checkout, so it is excluded from the accepted no-card architecture.

Official reference: [Cloudflare R2 — Get started](https://developers.cloudflare.com/r2/get-started/).

**The current R2-backed Worker must not be deployed.** This PR removes the manual deployment workflow that previously attempted to create the R2 bucket. The R2 binding remains in the legacy Worker source until the replacement implementation is completed; removing only the binding now would break its build and runtime.

## Cloudflare-native replacement candidate

Cloudflare's official documentation currently lists these Free-plan constraints:

| Capability | Free limit / behavior | Design consequence |
|---|---|---|
| Workers | 100,000 requests/day; 10 ms CPU per ordinary Worker HTTP request; 128 MB memory | Keep Pages/Worker HTTP handlers thin. |
| SQLite Durable Objects | 5 GB total stored data per account; 100,000 requests/day; 13,000 GB-s/day; 100,000 SQL rows written/day | Store verified pieces in SQLite, but enforce an account-wide reservation budget with headroom. |
| Durable Object request CPU | 30 seconds by default | Run bounded transfer/finalization work in alarm/request slices. |
| SQLite BLOB / table row | 8 MB maximum | Use piece payloads below the hard limit; prototype currently caps a piece at 4 MiB. |
| Outbound connections | Six simultaneous outgoing connection attempts per invocation | Cap peer concurrency at or below six. |
| R2 | User's account requires subscription checkout | Excluded. |

Official sources:
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
- [SQLite-backed Durable Object Storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
- [TCP sockets](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/)
- [R2 setup](https://developers.cloudflare.com/r2/get-started/)

Important distinction: the 10 ms CPU limit applies to ordinary Workers HTTP invocations. Durable Objects have a separate 30-second default CPU budget per request/alarm. This does not remove daily request, duration, or SQL row limits.

Free-plan operations fail when their free limits are exhausted; they do not silently become paid operations. Nonetheless, Vivid must not deploy until the account's plan and current resource usage are confirmed.

## Phase 1 changes delivered in this PR

- Add an isolated `SqlitePieceStore` adapter using a Durable Object's existing `ctx.storage.sql`.
- Store one verified piece per SQLite BLOB row.
- Enforce a caller-supplied per-object byte budget before writes.
- Support defensive read-back, idempotent replacement, deletion, clear, and byte accounting.
- Reject unsafe indexes, empty payloads, and piece payloads larger than the prototype's 4 MiB ceiling.
- Add deterministic tests for round-trip integrity, defensive copies, replacement, quota rejection, invalid values, and cleanup.
- Add an anonymous Pages bridge regression test; no visitor Authorization header or Vivid/Firebase session is required for the torrent bridge route. The service-to-service token remains server-side.
- Remove the manual deployment workflow that provisioned the R2 bucket.
- Update the service README so nobody mistakes the legacy R2 implementation for the approved no-card production path.
- Add this architecture and platform audit.

The SQLite adapter is deliberately **not wired into production transfer routes in Phase 1**. It proves a bounded storage component and establishes the integration seam. It does not claim a live Cloudflare deployment or successful real torrent transfer.

## Phase 2 integration direction

1. Add a global Durable Object quota coordinator. Each session reserves bytes before accepting a task and releases reservations on cleanup/expiry. The initial account-wide ceiling should be no more than 4,000,000,000 bytes, including the coordinator and other Vivid SQLite usage, subject to a live account-usage check.
2. Persist torrent metadata and verified pieces in Durable Object SQLite, removing R2 from the anonymous download path.
3. Stream selected file ranges directly from verified piece BLOBs; avoid assembling a second full copy.
4. Persist task state and resume after an alarm/runtime restart by requesting only missing or unverified pieces.
5. Preserve anonymous Pages inspect/create/status/fetch while keeping the Worker service secret server-side.
6. Preserve HTTP tracker discovery and outbound TCP peer transfer. Return actionable errors for UDP/DHT-only magnets instead of an indefinite "Connecting to peers..." state.
7. Keep optional Vivid sign-in separate from the transfer engine. Do not add daily product quotas.
8. Add real Cloudflare Free integration tests for quota exhaustion, cleanup, pause/resume, restart recovery, and HTTP Range delivery.
9. Verify one complete authorized test torrent through the real deployed path before calling the engine production-ready.

## Acceptance gates

Phase 1 is complete only when its code, documentation, and CI are reviewed and green. The live production replacement is **not** complete at the end of Phase 1.

Before production enablement:
- No R2 binding, R2 bucket, VPS, Container, Workers Paid plan, paid API, or billing checkout in the production path.
- Account-wide SQLite reservations prevent concurrent tasks from exceeding the configured storage budget.
- Anonymous inspect/create/status/fetch works without a Vivid account.
- Verified data only is ever exposed as downloadable output.
- CI passes, and a real Cloudflare Free deployment plus authorized test torrent passes end-to-end.

## Explicit non-goals

- No Android changes.
- No UI redesign.
- No Vivid account requirement.
- No daily download quotas.
- No season packs or multi-file archive flow.
- No seeding/upload.
- No promise that every public magnet works; HTTP(S)-tracker availability and peer reachability remain requirements.
