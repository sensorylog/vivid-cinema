# Vivid download bridge

This optional service gives the Vivid website a server-side BitTorrent transport. It runs WebTorrent in Node.js, where the client can use ordinary TCP/UDP peers and DHT, then streams the selected video to the website over HTTPS. The browser never receives the bridge token.

## Deploy

Run this container on a Linux VPS or another Docker host with outbound TCP/UDP connectivity. Open/forward the peer port (TCP and UDP 6881 by default) so ordinary BitTorrent peers can reach the bridge. Put the HTTPS API behind a reverse proxy; do not expose port 8787 directly to the public internet.

```sh
docker build -t vivid-download-bridge ./services/download-bridge
docker run -d --name vivid-download-bridge --restart unless-stopped \
  -p 127.0.0.1:8787:8787 \
  -e VIVID_DOWNLOAD_BRIDGE_TOKEN="$(openssl rand -hex 32)" \
  -e MAX_TORRENT_JOBS=2 \
  vivid-download-bridge
```

Configure the reverse proxy to forward HTTPS requests to `127.0.0.1:8787`. Keep `/health` available to the Cloudflare proxy and protect all `/v1/*` routes with the bearer token. The service itself enforces the token on every API operation.

In Cloudflare Pages project settings, add these server-side variables/secrets:

- `VIVID_DOWNLOAD_BRIDGE_URL`: the HTTPS origin of the bridge, e.g. `https://download-bridge.example.com`
- `VIVID_DOWNLOAD_BRIDGE_TOKEN`: the same random token used by the container

Do not add the token to frontend JavaScript or a public Pages variable. Redeploy Pages after setting the values. The website checks bridge health automatically and prefers the bridge when it is available.

## API and safeguards

- `GET /health` reports readiness and available job slots.
- `POST /v1/inspect` accepts a magnet and returns video file indexes, names and sizes.
- `POST /v1/download` accepts selected file indexes and streams one file or a ZIP season pack.
- The service strips untrusted tracker/web-seed URLs from bridge magnets and uses a small curated tracker set plus Node's DHT/TCP/UDP capabilities.
- Bearer-token comparison is constant-time; request bodies, concurrent jobs and selected file counts are bounded.
- Uploading back to the swarm is disabled by default. The bridge only downloads and streams to the requesting website user.
- Temporary torrent data is removed after an idle timeout or service shutdown.

## Important operational boundary

The bridge is a separate server process and needs a reachable host with outbound BitTorrent connectivity. A Cloudflare Pages Function cannot be assumed to provide a persistent Node torrent client or a public TCP/UDP listener. Until this service is deployed and the two Cloudflare secrets are configured, Vivid automatically falls back to browser WebTorrent/WebRTC and valid HTTPS web seeds. That fallback still cannot connect to TCP/UDP-only peers.

The bridge does not make an unseeded torrent downloadable: at least one reachable peer or valid web seed must have the required pieces. Monitor VPS bandwidth, disk usage and provider terms before enabling it for public traffic.
