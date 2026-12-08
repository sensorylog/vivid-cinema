# DurableTorrent API — SQLite edition

The Worker is a Cloudflare Worker backed by two SQLite Durable Object classes:
one Durable Object per torrent session and one account-wide quota coordinator.
There is no R2 binding.

## Authentication

All `/api/*` routes require `Authorization: Bearer <API_TOKEN>`. The health
routes are public. Configure `API_TOKEN` as a Worker secret; the Cloudflare
Pages download bridge forwards its matching `VIVID_DURABLE_TORRENT_TOKEN`.

## Endpoints

```text
GET    /health
GET    /health/sqlite
GET    /api
POST   /api/torrents/inspect
POST   /api/torrents                 raw .torrent body; files/ranges/trackers in query
POST   /api/magnets/inspect          JSON { magnet, trackers?, files?, ranges? }
POST   /api/magnets                  JSON { magnet, trackers?, files?, ranges? }
GET    /api/torrents/:infoHash       task status
GET    /api/torrents/:infoHash?bits=1 status plus verified-piece bitfield
POST   /api/torrents/:infoHash/start
POST   /api/torrents/:infoHash/pause
POST   /api/torrents/:infoHash/tick  debug: run one scheduler wave
POST   /api/torrents/:infoHash/trackers
POST   /api/torrents/:infoHash/cleanup
POST   /api/torrents/:infoHash/expire
GET    /api/torrents/:infoHash/download
GET    /api/torrents/:infoHash/stream
GET    /api/torrents/:infoHash/manifest
DELETE /api/torrents/:infoHash
```

## Storage lifecycle

1. The Worker sends the raw `.torrent` bytes to the session Durable Object's
   internal `POST /metadata` endpoint. The bytes are stored in SQLite.
2. Magnet requests resolve BEP 9 metadata using HTTP(S) trackers, then persist
   the generated metainfo bytes in the same SQLite path.
3. Each received piece is SHA-1 checked. Only verified bytes are written to the
   `piece.payload` SQLite BLOB and marked verified in the same transaction.
4. The account quota Durable Object reserves the complete selected-piece BLOB
   size plus metainfo before task creation.
5. Completed files and HTTP ranges are streamed from verified piece BLOBs.
   No second assembled output file is created.
6. Expiry/deletion clear piece and metadata BLOBs and release the reservation.

`GET /health/sqlite` performs a harmless quota write/read/delete test and a five-byte piece BLOB
write/read/delivery/delete test through the same internal piece route used by
download delivery. It does not prove peer discovery or a complete torrent transfer.

## Protocol limits

HTTP(S) trackers and outbound TCP peers are supported. DHT, UDP trackers, uTP,
PEX, MSE/PE, IPv6 compact peers, web seeds, and seeding/upload are not
implemented. Magnets without an HTTP(S) tracker are rejected clearly.
