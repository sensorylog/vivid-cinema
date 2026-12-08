# Limitations and known gotchas

### Protocol / network

- **No DHT/UDP tracker/uTP.** A magnet without an HTTP(S) tracker cannot be resolved.
- **No MSE/PE encryption.** Some peers require encryption and will be skipped.
- **No IPv6 compact peers.** Only IPv4 compact peers and hostnames are accepted.
- **No Fast Extension / PEX / webseeds / rarest-first / endgame.**
- **No upload/seeding.** The client never sends unchoke, so it cannot serve pieces. Tracker `uploaded` is 0.
- **No partial-piece resume.** A failed piece is downloaded from the beginning.
- **Pause is cooperative.** It takes effect at the next scheduler check; a peer blocked in a socket read can delay it up to the idle timeout.
- **No TCP connection reuse across alarms.** Each wave reconnects.
- **Bitfield-less peers** are treated optimistically as having every piece; a missing piece may cause an idle timeout.
- **Tracker compatibility:** private trackers may require cookies, passkeys, or a specific `User-Agent`; announce tiers are flattened; no scrape.

### Playback and delivery

- **Sequential playback only.** Media pieces are downloaded in ascending order. The player appears after the first pieces are verified; seeking far ahead can wait up to 30 seconds or return `409`.
- **Single complete file only.** Multi-file selections, byte-range selections, and trimmed files are not playable; no transcoding/HLS.
- **Codec support is the browser's.** MKV/HEVC/AV1 may not play; the UI offers the raw stream URL.
- **Delivery reads SQLite BLOBs.** Each requested chunk reads its verified piece from the session Durable Object; no R2 read or assembled output object is involved.

### Platform / storage

- **Account-wide storage budget:** reservations are capped at 4,000,000,000 bytes across sessions. The reservation includes the full selected piece BLOB sizes and torrent metainfo.
- **SQLite row size:** piece length is capped in free-only mode to keep each BLOB within the configured safe size. Larger piece sizes are rejected.
- **DO SQLite init is O(wanted pieces).** The total-piece and selected-piece caps keep task creation bounded.
- **Free-plan CPU and request limits still apply.** Tracker parsing, metainfo parsing, and SHA-1 verification consume Worker/DO CPU; no paid-plan CPU override is configured.
- **Alarm wall clock is bounded.** Download waves stop before the Durable Object alarm wall-clock ceiling.
- **DO eviction:** in-memory claims/bitfields are lost; SQLite rebuilds them at the next wave. A TCP socket can keep a DO active while a peer read is in progress.

### UI / security

- The public Vivid Pages bridge uses a server-side token to authenticate with the Worker. Never expose the Worker API token in browser JavaScript.
- The Worker API rejects mutations without `API_TOKEN`; configure the same secret in the Pages bridge as `VIVID_DURABLE_TORRENT_TOKEN`.
- Tracker URLs and peer endpoints are supplied by torrent metadata. Keep the configured outbound network restrictions in place.
- Torrent filenames are sanitized for download headers; original file paths remain in task metadata.

### Legal

BitTorrent is a legitimate protocol. Download only content you have the rights to. This service intentionally does not upload/seed, but that does not remove legal or network-policy obligations.
