# Architecture — SQLite-only DurableTorrent

## What is implemented

- BitTorrent metainfo parsing and SHA-1 info-hash validation.
- HTTP/HTTPS tracker announces and compact IPv4 peer discovery.
- Outbound TCP peer connections through `cloudflare:sockets`.
- BEP 9 metadata exchange over BEP 10 extended messages.
- Piece request pipelines, SHA-1 verification, retries, peer bookkeeping, and
  Durable Object alarm-driven download waves.
- One SQLite Durable Object per torrent session.
- Account-wide SQLite quota reservations serialized by a second Durable Object.
- Direct HTTP download and range streaming from verified SQLite piece BLOBs.

## Storage path

```text
.torrent / BEP 9 metadata
          |
          v
Session Durable Object SQLite (meta.blob_value)
          |
          v
HTTP(S) tracker -> outbound TCP peer -> piece bytes
                                  |
                                  v
                         SHA-1 verification
                                  |
                                  v
                     SQLite piece.payload BLOB
                                  |
                       completed / streaming
                                  |
                                  v
                       HTTP range response
```

There is no R2 bucket, staging prefix, multipart assembly, or second full-file
copy. The Worker Wrangler configuration intentionally contains no R2 binding.

## Durable Object model

- `TorrentSession`: one instance per info hash. Owns task state, piece rows,
  peer/tracker tables, alarms, and the raw verified piece payloads.
- `StorageQuota`: one account-wide instance. Serializes reservations so
  concurrent tasks cannot all claim the same free storage capacity.

The account storage ceiling is a conservative 4,000,000,000-byte reservation
budget. It is an infrastructure safety limit, not a per-user subscription
quota. Each reservation includes the full piece BLOB sizes, not merely the
selected file byte count, plus torrent metainfo.

## Completion and delivery

Once every wanted piece has been persisted and verified, the task becomes
completed. The Worker maps requested output offsets through the selected source
ranges, reads only the necessary piece BLOB, and returns the requested bytes.
HTTP `Range` requests are supported. No output concatenation or duplicate
storage is performed.

## Protocol limitations

UDP trackers, DHT, uTP, PEX, MSE/PE, IPv6 compact peers, Fast Extension, web
seeds, rarest-first, endgame mode, and seeding/upload are not implemented.
A magnet must provide at least one usable HTTP(S) tracker. The service is
outbound-only and cannot seed.

## Operational verification

- Type-check the Worker.
- Run SQLite storage tests.
- Run Wrangler deployment dry-run.
- Run a real small test torrent against a deployed Worker before production use.
- `GET /health/sqlite` checks quota SQLite and the internal piece delivery route; it is not a torrent end-to-end test.
