# Vivid DurableTorrent transfer service

This directory contains the Cloudflare Worker + SQLite Durable Object BitTorrent service for the Vivid Cinema **website**. It is not used by the Android app.

## Storage architecture

The transfer lifecycle is now implemented without an R2 binding:

- Uploaded `.torrent` metadata is stored as a SQLite BLOB in the torrent session Durable Object.
- Magnet metadata is resolved through the existing HTTP(S)-tracker / BEP 9 flow and stored in the same SQLite metadata row. Inspect-only metadata is reused by the subsequent start request and expires after 15 minutes if no task is created.
- A piece is SHA-1 verified before its payload is committed to the SQLite `piece` row.
- The account-wide `StorageQuota` Durable Object serializes storage reservations across sessions.
- Completed downloads and HTTP byte ranges are streamed directly from verified SQLite piece BLOBs. The engine does not assemble a second full output copy.
- Expiry and deletion remove SQLite payloads and release the account reservation.
- `wrangler.toml` has no R2 bucket binding and the Worker environment has no R2 bucket type or secret.

The Worker exposes `GET /health/sqlite` as a small live Durable Object SQLite write/read/delete smoke test. It does not simulate a torrent transfer.

## Current protocol limits

The Worker supports HTTP(S) tracker discovery, outbound TCP peer connections, BEP 9 metadata exchange, piece requests, SHA-1 verification, retries, Durable Object alarms, and range delivery. DHT and UDP trackers, uTP, PEX, MSE/PE, IPv6 compact peers, web seeds, and seeding/upload are not implemented. A magnet without a usable HTTP(S) tracker is rejected with a clear error.

## Safety and deployment

- Website only; no Android changes.
- Vivid sign-in is not required by the transfer engine.
- No R2, paid VPS, paid API, or credit-card-backed storage service is required by this Worker.
- The account-wide SQLite reservation ceiling is deliberately conservative and is not a user-facing subscription quota.
- Do not deploy until the current branch passes CI and a real small test torrent has been completed and downloaded through the deployed Worker.
- No deployment is triggered by this PR. Merge and deployment remain separate actions.

## Deployment wiring (after the PRs are merged)

1. From `services/durabletorrent`, deploy with Wrangler using
   `wrangler deploy --config wrangler.toml`. The configuration creates the
   `TorrentSession` and `StorageQuota` SQLite Durable Object migrations; it
   does not provision or bind R2.
2. Set the Worker secret `API_TOKEN` with `wrangler secret put API_TOKEN`.
3. In Cloudflare Pages project settings, set the server-side variables:
   - `VIVID_DURABLE_TORRENT_URL`: the deployed Worker HTTPS origin
   - `VIVID_DURABLE_TORRENT_TOKEN`: the same value used for Worker `API_TOKEN`
4. Redeploy Pages after saving the variables. The existing same-origin
   `/api/downloads/bridge` function then forwards anonymous website download
   actions to this Worker; the token stays server-side.

Do not paste the Worker token into browser code. The Worker health endpoint
reports `apiReady: true` only when `API_TOKEN` is configured.

## Verification

- `npm run typecheck` checks the Worker TypeScript.
- `npm run test:sqlite-store` tests the SQLite piece-store adapter.
- Repository CI runs the existing Windows torrent download engine integration test.
- A successful `GET /health/sqlite` proves only that the deployed SQLite Durable Object can write, read, and delete a small BLOB. A real test torrent is still required to validate tracker discovery, peer transfer, piece persistence, resume, and file delivery end-to-end.
