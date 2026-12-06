# Vivid DurableTorrent transfer service

This is an isolated Cloudflare Worker transfer engine vendored from [DurableTorrent](https://github.com/yukarikaname/durabletorrent) under its MIT license. It uses Cloudflare Workers, Durable Objects (SQLite), outbound TCP sockets and R2 to retrieve and verify selected torrent files. The existing Vivid Pages app remains the user interface.

## Important boundaries

- This is a proof-of-concept transfer engine, not a production-proven replacement for the existing Node bridge.
- It discovers peers through HTTP(S) trackers only. It does not implement DHT, UDP trackers, uTP, PEX, IPv6 compact peers, MSE/PE encryption or web seeds. Magnets without a reachable HTTP(S) tracker will fail.
- The upstream project reports a successful SHA-256-verified 8.4 MB Debian test-swarm transfer. That does not establish reliable large-file or anime-swarm performance.
- Free Workers have a 10 ms CPU limit per invocation. Cloudflare Workers Paid is recommended for realistic transfers. R2 currently includes 10 GB-month storage, 1 million Class A operations and 10 million Class B operations per month; usage beyond included allowances may incur charges, although R2 egress is free. Configure a Workers spending limit before enabling public traffic so new invocations can be rejected after the chosen budget is reached.
- The engine stores the completed file in R2 until its retention expiry. Configure conservative retention and monitor account usage.
- Only download material you have permission to access. This service does not seed or upload pieces.

## Provisioning

1. Create an R2 bucket named `vivid-durabletorrent-blobs` in the Cloudflare account used for the Worker.
2. From this directory, install dependencies and run `npm run typecheck`.
3. Set a strong API secret: `npx wrangler secret put API_TOKEN`.
4. Deploy only after reviewing Cloudflare plan limits and R2 costs: `npm run deploy`.
5. Set the Worker URL and the same API token as server-side secrets in the Vivid Cinema Pages project:
   - `VIVID_DURABLE_TORRENT_URL` (Worker origin, HTTPS only)
   - `VIVID_DURABLE_TORRENT_TOKEN` (same secret as `API_TOKEN`)

Do not expose the token in browser JavaScript. The Pages Function is the authenticated server-to-server adapter.

## Deployment from GitHub (no local computer required)

After this PR is merged, add these repository Actions secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and `VIVID_DURABLE_TORRENT_API_TOKEN`. Then open GitHub Actions, choose **Deploy Vivid DurableTorrent Worker**, and explicitly confirm the deployment. This workflow creates the R2 bucket if it is missing, installs and typechecks the Worker, stores `API_TOKEN` as a Cloudflare secret, and deploys the Worker. It runs only when manually dispatched; it does not deploy on push or merge. Afterward, set `VIVID_DURABLE_TORRENT_URL` and `VIVID_DURABLE_TORRENT_TOKEN` as server-side secrets in the Vivid Pages project.

## API

The worker exposes `POST /api/magnets/inspect`, `POST /api/magnets`, `GET /api/torrents/:infoHash`, `GET /api/torrents/:infoHash/download`, and the remaining status/cleanup endpoints documented in [docs/API.md](docs/API.md). All mutating API calls require `API_TOKEN`; health checks are public.

## Upstream license and limitations

See [LICENSE](LICENSE), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and [docs/LIMITATIONS.md](docs/LIMITATIONS.md). The upstream source is included with minimal deployment hardening; preserve its MIT copyright notice.
