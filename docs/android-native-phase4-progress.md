# Phase 4 — Android downloads and offline library

**Status:** Implementation started; provider source integration and device acceptance remain open.  
**Branch:** `rebuild/android-native-v1`  
**Delivery:** Still one PR for all five phases.

## Implemented foundation

- Native download queue metadata is persisted in an app-private SQLite database. Queue state is separate from encrypted source credentials.
- Download source URLs and permitted request headers are stored in AES-GCM encrypted files using an Android Keystore key; the database stores only content identity, title, filename, host, status, progress and local URI.
- A source is rejected unless it explicitly declares offline authorization, supplies an HTTPS URL and allowlists its host.
- Redirects are followed manually, limited to five hops, and every destination must remain HTTPS and on the source allowlist.
- Direct-file transfers run through WorkManager with a connected-network constraint and a foreground progress notification.
- Partial files remain in private app storage. Resume requests use HTTP Range and verify the returned Content-Range before appending. If the server does not support range resume, the partial is safely restarted rather than corrupted.
- Optional SHA-256 integrity verification runs before a file is marked complete.
- Default completed-file storage is private app storage. A persisted Storage Access Framework folder can be selected; the verified private partial is copied into that folder only after transfer completion. If folder permission is revoked or the folder becomes unwritable, the job fails without losing its private partial.
- Queue actions include pause, resume, cancel and remove. Completed files can be played locally with Media3 without opening a streaming provider.
- The Downloads screen explicitly explains that the current third-party embed players are streaming-only and are not valid download sources. No download action is exposed for an iframe URL.

## Torrent decision

**No-go for shipping torrent support in this phase.** The existing Windows WebTorrent implementation is documented, but an Android libtorrent prototype has not yet passed real-device process-death, pause/resume, background execution, battery, ABI and recovery tests. The native Android app therefore does not expose torrent search or magnet downloads. The unused libtorrent native libraries are not included in the app's download runtime. Reconsider only after a lawful seeded-test prototype passes the acceptance gate; the Windows engine remains untouched.

## Still required before Phase 4 can close

1. Connect an actual provider/backend contract that returns explicitly authorized, non-expired direct-file download sources. The existing third-party player embeds do not provide this contract.
2. Add Media3 offline HLS/DASH track downloads for sources whose provider explicitly grants offline access.
3. Add automated transfer tests for HTTP 200, valid 206 resume, invalid Content-Range, redirects, expiry, SHA-256 mismatch, process death, and unavailable SAF destinations.
4. Verify notification permission handling and foreground transfer behaviour on Android 13+ and Android 14+.
5. Test on physical devices with a lawful test asset, including both private storage and a user-selected folder, low storage, network loss and reboot.

**Important:** The current Downloads UI can manage completed/queued jobs but will correctly show an empty queue until an authorized source is supplied. No provider URL is guessed, scraped from an embed, or treated as permission to save a stream.
