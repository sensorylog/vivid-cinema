# Vivid download service — Oracle Always Free deployment profile

## Purpose and boundary

Oracle hosts only the persistent download backend that Cloudflare Pages cannot run continuously:

- PostgreSQL for durable task and token records.
- Gopeed v2.0.0 for the actual single-file transfer.
- Vivid's Node control plane for ownership, quotas, task state, verification, delivery tokens and cleanup.
- Caddy for the public HTTPS entry point.

The Vivid website, title pages, playback, discovery providers, Firebase authentication, ads, analytics and static assets stay on Cloudflare and their existing providers. Do not move the website to this VM.

This profile deliberately does not create an Oracle Load Balancer, managed database, Kubernetes cluster, Object Storage bucket, second VM or separate analytics/automation service. Those are unnecessary for the current download design and may introduce cost or operational complexity.

## Target free configuration

Use only resources visibly marked **Always Free-eligible** in the Oracle console:

| Resource | Initial choice |
|---|---|
| Compute | VM.Standard.A1.Flex, 1 OCPU, 6 GB RAM |
| Image | Canonical Ubuntu 24.04 LTS for ARM |
| Boot volume | 160 GB |
| Public IPv4 | One ephemeral public IPv4 |
| VCN/subnet | One VCN and public subnet |
| Other Oracle services | None |

The 160 GB boot volume holds Ubuntu, Docker images, PostgreSQL, Gopeed state and download files. Docker's named volumes persist on that boot volume. Do not create a second disk for this initial deployment.

Oracle's current Always Free allowance is 2 OCPUs and 12 GB RAM total for A1, 200 GB combined boot/block storage, and up to 10 TB/month outbound transfer. The boot volume counts toward the 200 GB total. Keep the instance at 1 OCPU / 6 GB and the boot volume at 160 GB; do not add paid resources or upgrade the tenancy. See Oracle's [Always Free resource limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) and [block volume allowance](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm).

Capacity in the selected home region is not guaranteed. If Oracle reports out of host capacity, wait and retry; do not switch to a paid shape. Oracle may also reclaim an A1 instance it classifies as idle when CPU, network and (for A1) memory utilization all remain below its published thresholds over a seven-day period. This is a real availability risk for a low-traffic service; Always Free does not mean guaranteed capacity or uninterrupted hosting. Do not generate artificial traffic just to influence reclamation checks.

## Network boundary

The only public application ports are:

- TCP 80 — Caddy certificate validation and HTTP-to-HTTPS redirect.
- TCP 443 — Vivid's HTTPS download API and file delivery.

SSH TCP 22 must be restricted to the administrator's current trusted IP or a controlled OCI console access path. Never open SSH to the entire internet.

Do not publish or create ingress rules for:

- PostgreSQL TCP 5432.
- Vivid control plane TCP 8788.
- Gopeed API TCP 9999.
- Any Docker or database administration port.

Gopeed, PostgreSQL and the control plane communicate only over Docker's private network. Caddy is the only container with public host ports. The current setup needs outbound TCP and UDP for Gopeed's peer connections and ordinary outbound HTTPS for service dependencies. Do not open an inbound BitTorrent port unless runtime testing demonstrates a concrete need.

Oracle enforces network rules at the VCN/NSG layer as well as the Ubuntu host firewall. Both layers must agree. Oracle recommends network security groups and minimum-required ingress rules: [Oracle security rules](https://docs.oracle.com/en-us/iaas/Content/Network/Concepts/securityrules.htm).

## HTTPS hostname requirement

The Cloudflare Pages Functions require `VIVID_DOWNLOAD_CONTROL_URL` to be an HTTPS URL. Caddy obtains and renews a public certificate automatically.

Before starting the stack:

1. Obtain a stable DNS hostname (a domain/subdomain you control, or a free DNS hostname that supports an A record). For a zero-cost starting option, DuckDNS provides free `duckdns.org` subdomains and an HTTPS IP-update API: [DuckDNS FAQ](https://www.duckdns.org/faqs.jsp) and [API specification](https://www.duckdns.org/spec.jsp).
2. Point its A record to the Oracle VM's public IPv4. The VM normally keeps its ephemeral address while it exists; update DuckDNS if the instance is replaced and the IP changes.
3. Set that exact hostname as `DOWNLOAD_DOMAIN` in the server's `.env`.
4. Allow TCP 80 and 443 to reach Caddy so it can obtain and renew the certificate.

The existing `vivid-cinema.pages.dev` address is the website hostname; it is not a DNS zone that can be pointed at the Oracle VM. Do not use plain HTTP, a self-signed certificate, or an ephemeral quick-tunnel URL for production. If a stable hostname is not available, stop here and resolve that prerequisite before deploying.

## Container profile and resource limits

Run from this directory with both Compose files:

```sh
docker compose -f docker-compose.gopeed.yml -f docker-compose.oracle.yml config
docker compose -f docker-compose.gopeed.yml -f docker-compose.oracle.yml up -d --build
docker compose -f docker-compose.gopeed.yml -f docker-compose.oracle.yml ps
```

The Oracle overlay applies these initial limits:

- Gopeed: maximum two running tasks, 3 GB container memory.
- Vivid control plane: maximum two active jobs globally, one per account, 768 MB memory.
- PostgreSQL: 768 MB memory.
- Caddy: 128 MB memory.
- Delivery: maximum two concurrent file streams.
- Maximum selected file: 50 GB.
- Minimum free-disk reserve: 10 GB.
- Completed file retention: six hours after verification.
- Logs: JSON log rotation at 10 MB, three files per long-running container.

These are conservative starting limits, not a performance guarantee. Keep the global job cap at two until real transfer tests show the VM has comfortable CPU, memory, disk and network headroom. Do not raise limits merely because the container starts.

Before starting a transfer, the control plane reserves the expected remaining bytes for active jobs and checks the real free space on the download filesystem. Bytes already downloaded—including completed files still inside the six-hour retention window—are already reflected in the filesystem's free-space reading and are not counted a second time. The Oracle profile keeps an additional 10 GB free-space margin.

## Secrets

Copy `.env.oracle.example` to `.env` on the VM and replace every placeholder with a unique random value. Generate secrets on the VM with a cryptographically secure generator such as `openssl rand -hex 32`. Use separate values for:

- `POSTGRES_PASSWORD`
- `GOPEED_USERNAME`
- `GOPEED_PASSWORD`
- `GOPEED_API_TOKEN`
- `VIVID_DOWNLOAD_IDENTITY_SECRET`

Never commit the populated `.env`, put secrets in the browser, or reuse the identity secret as a Gopeed or PostgreSQL password. The identity secret must be identical in the control-plane container and Cloudflare Pages secrets.

## Cloudflare Pages configuration

After Caddy reports healthy and the HTTPS hostname works, configure these server-side Pages secrets:

- `FIREBASE_WEB_API_KEY` — the existing Firebase project's web API key.
- `VIVID_DOWNLOAD_CONTROL_URL` — `https://<DOWNLOAD_DOMAIN>`, with no path suffix.
- `VIVID_DOWNLOAD_IDENTITY_SECRET` — exactly the same secret used by the Oracle control-plane container.

The browser continues to call Vivid's same-origin `/api/downloads/service` and `/api/downloads/file` endpoints. It never receives the Oracle URL as an authorization credential, the Gopeed API token, the Gopeed username/password, the database password or the HMAC secret.

## Persistent data and safe operations

- PostgreSQL data, Gopeed task state and downloaded files are stored in Docker named volumes on the persistent Oracle boot volume.
- Use `docker compose stop` or `docker compose down` to stop services. **Never use `docker compose down -v`**; that deletes the persistent volumes.
- Keep the six-hour retention and 10 GB disk reserve enabled.
- Check free disk space, memory, CPU and outbound transfer in Oracle before raising concurrency or file-size limits.
- Back up PostgreSQL and the boot volume before changing database or container versions.
- Do not expose PostgreSQL, Gopeed or the control-plane port to make troubleshooting easier.

## Acceptance gate — no production claim before these pass

1. Compose configuration validates; PostgreSQL, Gopeed and the control plane pass their health checks.
2. Caddy starts, obtains a valid public TLS certificate for `DOWNLOAD_DOMAIN`, and successfully proxies `/health`.
3. Cloudflare Pages can reach the service using its HTTPS URL and the signed identity assertion.
4. A lawful test torrent completes; exactly the selected single file is saved in the expected private directory.
5. PostgreSQL and Gopeed state survive container and VM restarts.
6. The control plane correctly accounts for active and completed files, rejects work when disk headroom is insufficient, and removes files after expiry.
7. Vivid's title-page button completes a real browser download on Android, including a resumed byte-range request.
8. Account isolation, cancellation, expiry, quota enforcement, and 200/206/416 delivery behavior pass against the deployed host.

Until these checks pass, the Oracle profile is deployment preparation only. A green unit test or healthy container does not prove that Vivid's Download button works end to end.

## Known external prerequisites

- Oracle must actually provision the selected Always Free A1 instance in the chosen home region.
- Oracle signup may require an accepted payment card for identity verification. Do not upgrade the account or create anything without the Always Free-eligible label.
- A stable DNS hostname is required for HTTPS.
- The host's current acceptable-use terms and the exact lawful workload must be checked before enabling live transfers.
- No live Oracle instance, public hostname, or completed real-device download is implied by this configuration.
