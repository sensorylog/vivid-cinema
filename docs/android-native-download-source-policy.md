# Android download-source authorization policy

**Status:** Locked for the native rebuild. This policy governs direct, adaptive-stream and torrent downloads. It is not a source-discovery catalogue.

## 1. Non-negotiable authorization rule

A playable URL is not automatically a downloadable URL. The app may download media only when the content provider or Vivid's authorized backend explicitly grants offline/download rights for that asset, account and active profile. A public torrent index, magnet link, embedded player, browser network request or discoverable media URL is not proof of permission.

The Android client must not bypass DRM, paywalls, provider access controls, signed URL expiry, geographic restrictions or profile/Kids restrictions.

## 2. Source capability types

| Type | Allowed only when | Native implementation |
|---|---|---|
| Direct file | Provider issues an explicit download capability for a concrete file and the current user/profile is entitled. | Resumable HTTP(S), Range/ETag validation, checksums where supplied, queue and retry handling. |
| HLS | Provider explicitly supports offline access for this asset and supplies the required offline licence/keys where applicable. | Media3 DownloadService/DownloadManager with provider-approved offline licence flow. |
| DASH | Provider explicitly supports offline access for this asset and supplies the required offline licence/keys where applicable. | Media3 offline download and licence flow. |
| Torrent | A rights-cleared provider or Vivid backend authorizes the specific infohash/magnet/torrent for the current user/profile. | libtorrent4j engine; file selection, piece verification, fast-resume data and bounded background transfer. |

An iframe/embed provider is playback-only unless its provider contract separately exposes an authorized offline capability. Never extract an iframe's internal media URL and silently convert it into a download source.

## 3. Server-issued download capability

Before creating a job, the Android app must request a server authorization decision using a Firebase ID token and the active profile-session token/claims. The server must verify:

- authenticated Firebase UID and active profile session;
- profile ownership and Kids-profile restrictions;
- current entitlement and asset availability;
- provider-specific offline/download permission;
- source type and approved host/provider;
- expiry, quota, concurrency and any regional restrictions.

The response should be a short-lived, narrowly scoped capability containing at least: asset ID, UID/profile binding, source type, provider ID, approved source locator, expiry, permitted operation, and optional expected size/hash. Signed URLs and capabilities must never be written to logs or analytics. The server remains authoritative; client-side UI checks are not authorization.

Reject expired, mismatched, revoked or unsupported capabilities. Revalidate authorization when resuming a job after a long interruption.

## 4. Torrent source discovery and use

- The Android app will use libtorrent4j only as a transfer engine; it will not port the Windows torrent-search-api scraper or automatically query public torrent indexes.
- Torrent metadata must originate from an authorized Vivid/provider catalogue or a user/provider workflow that has explicitly verified rights to the content.
- Store the rights/authorization reference with the job, not just the magnet URI.
- Do not seed or redistribute completed content unless the applicable provider licence expressly permits it. Default to no intentional seeding after completion.
- Validate infohash, selected file paths, total size, path traversal, symlinks and available storage before writing.
- Torrent transfer is unavailable when authorization is absent, even if DHT/trackers can find peers.

## 5. Storage and lifecycle

- App-private storage is the default and the resumable staging location.
- User-selected destinations use Android's Storage Access Framework and persisted URI permissions.
- Do not assume every SAF document provider supports random writes, seek or atomic rename. If it does not, stage in app-private storage and export the completed file with verified copy/size checks.
- Keep job state in a durable database, with stable job IDs and UID/profile ownership. Persist source capability expiry and resume metadata securely.
- Background transfer must use Android-compliant foreground execution and notifications where required; cancellation, pause, process death and reboot recovery must have explicit state transitions.
- Never expose a private file path or another profile's download through an unscoped content URI.

## 6. Unsupported cases

The native app must refuse to download:
- ordinary watch/player URLs that have no explicit offline capability;
- DRM-protected content when no provider-authorized offline licence flow exists;
- iframe-only providers without a documented download API;
- public-index torrents without rights clearance;
- content belonging to another account/profile or outside the active entitlement.

This policy preserves the Windows downloader's useful job-management behaviour without copying its Electron/Node internals or inheriting unsafe assumptions about what can be downloaded.
