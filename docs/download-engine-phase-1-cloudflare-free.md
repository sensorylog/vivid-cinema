# Vivid Download Engine — Phase 1 Cloudflare-first audit

Status: **Phase 1 investigation and storage prototype**  
Scope: **Website only** (vivid-cinema.pages.dev). Android is explicitly out of scope.

## Product requirements locked for this work

- A visitor may inspect, create, and fetch a download without signing into Vivid.
- Vivid sign-in is optional and must not be introduced as a prerequisite for the anonymous torrent path.
- No daily movie/episode product quotas are part of Phase 1 or Phase 2's initial acceptance. Those are a later product decision.
- Infrastructure safety limits are still required: free-plan storage, request, connection, and abuse-protection ceilings must be enforced. They are not user subscription quotas.
- No paid VPS, paid API, R2 subscription, paid Cloudflare plan, credit-card setup, or surprise-billing dependency may be required.
- Keep Pages as the website host. Do not change playback, discovery, or Android.
- One pull request per phase. Do not merge or deploy without owner approval.

## Repository audit: what already exists

The current main branch already contains services/durabletorrent, a Cloudflare Worker + SQLite Durable Object proof of concept. It is not necessary to invent a browser TCP emulator.

The existing service already implements a useful BitTorrent subset:

- HTTP/HTTPS tracker announces and IPv4 peer lists.
- Outbound TCP peer handshakes using Cloudflare's cloudflare:sockets API.
- BEP 9 metadata exchange over the peer-wire protocol.
- Piece requests, SHA-1 verification, retry handling, and alarm-driven transfer waves.
- Durable Object SQLite task state.
- R2-backed piece staging, output assembly, and file delivery.

This is a real protocol implementation running server-side. It is fundamentally different from browser WebTorrent: WebTorrent in a browser uses WebRTC and cannot directly connect to ordinary TCP/UDP BitTorrent peers. See the [WebTorrent project documentation](https://github.com/webtorrent/webtorrent#readme).

### Existing protocol limitations

The current DurableTorrent implementation does **not** implement DHT, UDP trackers, uTP, PEX, MSE/PE encryption, IPv6 compact peers, web seeds, or seeding/upload. A magnet must contain a reachable HTTP(S) tracker or have one supplied separately. This means it is a deliberately limited TCP/HTTP-tracker client, not a complete native-client replacement.

These limitations must be communicated accurately. A WebRTC-to-TCP bridge or WASM build does not magically create UDP or DHT support; the runtime still needs an actual transport and reachable peer addresses.

## The blocker against the no-card requirement

The current DurableTorrent worker binds an R2 bucket for torrent metadata, verified-piece staging, final output, and range delivery. R2 is not eligible for this project under the user's requirement: Cloudflare's official setup guide says an R2 subscription must be added through a checkout flow before using the service, even though the product has included free monthly usage.

Official source: [Cloudflare R2 — Get started](https://developers.cloudflare.com/r2/get-started/).

Therefore **do not deploy the existing R2-backed DurableTorrent configuration as the required free/no-card production path**.

## Cloudflare-native path that remains eligible for investigation

Cloudflare's current documentation establishes these relevant platform capabilities:

| Capability | Documented limit / behavior | Design consequence |
|---|---|---|
| Workers Free | 100,000 requests/day; 10 ms CPU per ordinary Worker HTTP request; 128 MB memory | Keep the Pages/Worker request handler thin. |
| Durable Objects, SQLite backend | Available on Free; 5 GB storage per account; 10 GB per object; 8 MB maximum SQL BLOB/row; 30 seconds CPU per DO request by default | Use one DO per torrent session and store verified pieces as bounded SQLite BLOBs. |
| Outbound TCP sockets | connect() supports outbound TCP; six simultaneous outgoing connections per request | The existing peer-wire transport is viable in principle; cap concurrent peers at or below six. |
| R2 | Requires an R2 subscription checkout | Excluded from the no-card path. |

Official sources:
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
- [TCP sockets](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/)
- [R2 setup](https://developers.cloudflare.com/r2/get-started/)

Important CPU distinction: the 10 ms Workers Free limit is the ordinary Worker HTTP-request budget. Durable Objects document a separate 30-second default CPU budget per DO request/alarm. The current repository's statement that all torrent parsing and SHA-1 work necessarily needs Workers Paid is too broad and must be revisited against the actual invocation path before production deployment. Do not increase cpu_ms beyond the Free default in the no-paid design.

## Phase 1 prototype delivered in this PR

This PR adds an isolated SqlitePieceStore prototype:

- Stores each verified piece as one SQLite BLOB row in the existing torrent-session Durable Object.
- Enforces a caller-supplied byte budget before writing.
- Supports idempotent replacement, read-back, deletion, and byte accounting.
- Rejects unsafe indexes, empty payloads, and pieces larger than the current 4 MiB piece ceiling.
- Includes deterministic tests for quota accounting and data integrity.

The prototype is deliberately **not wired into production transfer routes yet**. It proves the storage adapter's contract and provides a safe seam for Phase 2; it does not claim a live Cloudflare deployment or a successful real torrent transfer.

## Phase 2 implementation direction

If Phase 1 review accepts the direction, Phase 2 should:

1. Add a global Durable Object quota coordinator so the aggregate of all torrent sessions stays below a conservative account-wide SQLite budget (initial target: no more than 4 GiB of the documented 5 GB free account allowance, subject to Cloudflare's accounting units and existing DO usage).
2. Store torrent metadata and verified pieces in DO SQLite, eliminating R2 from the anonymous download path.
3. Stream the selected file from verified piece BLOBs using real HTTP Range semantics; avoid assembling a second full copy of each file.
4. Persist task state and resume by requesting only missing/unverified pieces after an alarm or runtime restart.
5. Keep the Pages bridge anonymous for visitors while retaining a server-side service secret between Pages Functions and the Worker.
6. Preserve HTTP tracker discovery and outbound TCP peer transfer; report unsupported UDP/DHT-only magnets clearly rather than showing an indefinite "Connecting to peers..." state.
7. Keep optional Vivid sign-in separate from the transfer engine. Do not add daily movie/episode quotas in this phase.
8. Test a complete authorized test torrent through the real deployed path before claiming production readiness.

## Acceptance gates

- No R2 binding, R2 bucket, VPS, Container, Workers Paid plan, paid API, or billing checkout is required.
- Anonymous inspect/create/status/fetch is covered by regression tests; server credentials never reach browser JavaScript.
- SQLite piece storage refuses writes beyond its configured budget and never reports unverified bytes as complete.
- A local/CI test suite passes.
- A real Cloudflare test deployment and a real authorized test torrent are still required before the engine can be called proven in production.

## Explicit non-goals

- No Android changes.
- No UI redesign.
- No Vivid account requirement.
- No daily download quotas.
- No season packs or multi-file archive flow.
- No seeding/upload.
- No promise that every public magnet works; HTTP(S)-tracker availability and peer reachability remain requirements.
