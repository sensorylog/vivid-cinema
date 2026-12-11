# Android download discovery and transfer policy

**Current status:** Android movie/episode transfers are disabled while Vivid replaces the previous Android transfer engine. This is intentional. The Android APK must not fall back to browser OPFS, IndexedDB, browser WebTorrent, public-index torrent discovery or the removed native workers/services.

## Required policy for the replacement

1. A playable iframe, embed URL, resolver URL or ordinary watch URL is not a download source.
2. Public torrent-index search results are not proof of offline rights and must not directly enqueue a transfer.
3. A source may be queued only after the Vivid server verifies provider rights, user entitlement, active profile policy, source type, expiry and source identity, and returns a short-lived profile-bound authorization grant.
4. Revalidate the grant and source fingerprint before resuming.
5. Do not bypass DRM, paywalls, account controls, CAPTCHAs or provider access controls.
6. Keep the transfer lifecycle native to Android. Website/PWA browser adapters and the Windows Electron download engine remain independent and unchanged.
7. Completed authorized files must remain playable inside Vivid's Media3 offline player.

## Cleanup behavior

- The title-page Download action reports that Android downloads are temporarily paused.
- My Downloads preserves the offline-player surface and can open an existing local video selected by the user.
- No previous queue, source metadata, partial file or completed file is deleted by this source cleanup. The removed runtime no longer manages or resumes those records.
