# Phase 4 — Runtime validation and hardening

**Status:** Source-level hardening and automated checks are implemented. Real-host acceptance testing remains intentionally pending for the Vivid owner to perform. This document does not claim a live torrent transfer, production readiness, or deployment.

## Completed in the feature branch

- Added dependency-aware service readiness: the private control plane reports healthy only when PostgreSQL responds, Gopeed's authenticated task API responds, and the configured download storage is accessible with free space.
- Kept readiness output limited to boolean dependency checks; database errors, Gopeed credentials, and storage internals are not exposed.
- Hardened restart reconciliation so a temporarily unavailable Gopeed API does not crash the resolving-task recovery pass. Recovery can retry when the worker returns.
- Made process shutdown wait for the HTTP server to stop accepting/serving requests before closing the PostgreSQL pool.
- Added regression coverage for all three readiness dependencies and for recovery while Gopeed is offline.
- Added the new readiness module and tests to the download CI workflow.

Existing Phase 1–3 protections remain in place: one selected video file per job, owner-scoped tasks, idempotent creation, quota/concurrency and disk reservations, private Gopeed API, short-lived file tokens, exact file-size/path verification, cleanup, and single-range delivery.

## Acceptance tests still requiring the real host

These checks cannot be honestly completed by source inspection or mocked CI. They must be verified against the actual persistent Docker host and Vivid HTTPS edge before production use.

| Check | Acceptance condition |
|---|---|
| Service readiness | /health is 200 only when PostgreSQL, authenticated Gopeed API, and download storage are all reachable; it becomes 503 when any dependency is unavailable |
| Single-file transfer | A suitable test torrent completes and only the selected movie/episode file appears in that job's output directory |
| Shared volume | Gopeed and the control plane see the same absolute output path and the final file passes exact-size verification |
| Restart recovery | Restart Gopeed and the control plane during a transfer; the existing task is recovered without creating a duplicate or losing ownership |
| Database durability | Restart PostgreSQL/containers and confirm task records, identity nonces, rate counters, and delivery-token hashes persist as expected |
| Browser delivery | Vivid's HTTPS endpoint returns correct HEAD, full-file 200, valid 206 ranges, invalid-range 416, filename, and content length |
| Resume | Interrupt a browser download and confirm the browser can continue with a subsequent byte-range request |
| Account isolation | A second Vivid account cannot read, cancel, or obtain a delivery token for another account's task |
| Quotas and limits | Daily quotas, per-account active jobs, global worker capacity, rate limits, file-size ceiling, and disk headroom behave as configured |
| Cleanup | Cancellation, failed tasks, expired tasks, and delivery-token expiry clean up only the matching task/file and release capacity |
| Rollback | Disable the new Gopeed path and restore the previous download path without breaking title discovery or normal playback |
| Host qualification | The provider confirms persistent storage, outbound TCP/UDP, sustained bandwidth, and permission for the intended lawful BitTorrent workload; no mandatory payment method is introduced |

Do not use copyrighted or otherwise unauthorized material for integration tests. A small test payload that the operator has permission to download and redistribute is sufficient to validate the transfer mechanics.

## Owner-side test handoff

When the host is available, the owner can perform the acceptance table above from the deployed environment and browser. No ADB, local development setup, or visitor-side Gopeed account is required. Record the host, container image digests, test torrent hash, selected file index/name/size, restart result, HTTP status/range results, and any failures. Never record passwords, API tokens, identity assertions, or delivery tokens.

## Phase 5 boundary

Phase 5 source implementation is complete on the feature branch. It delivers the cinematic Liquid Glass title-page download window, responsive mobile sheet, release cards and metadata, quality/file-size sorting, progress and speed presentation, cancellation and completion states, keyboard focus handling, light-theme styling, and reduced-motion/reduced-transparency fallbacks. Automated UI regression coverage runs with the download CI workflow. Real-device visual QA remains an owner-side check and is not represented as completed here.
