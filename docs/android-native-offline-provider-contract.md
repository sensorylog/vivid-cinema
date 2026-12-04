# Vivid Android offline-source provider contract

This contract connects Android's native download engines to a Vivid-managed catalogue of sources that have explicit offline rights. It is intentionally separate from the website's third-party embed players: a playable iframe or resolver URL is never an offline-download permission.

## Server endpoint

`POST /api/download-authorization`

Required headers:
- `Authorization: Bearer <Firebase ID token>`
- `X-Firebase-AppCheck: <valid native App Check token>`
- `X-Vivid-Client: android-native`
- `Content-Type: application/json`

Supported actions:
- `list`: `{ action: "list", contentId, profileId }` returns only quality/size/type metadata for currently authorized releases.
- `authorize`: `{ action: "authorize", contentId, profileId, releaseId }` returns the provider source and a signed, short-lived, profile-bound grant.
- `validate`: `{ action: "validate", contentId, profileId, releaseId, grant }` checks the grant signature, owner, profile, expiry and current provider source version, then renews it.

The endpoint verifies Firebase ID token, native App Check and the active Vivid profile-session claims through the existing profile-session service. It verifies profile ownership, honors the profile's download-disabled flag, and requires an explicit `kidsAllowed: true` flag for Kids profiles. Requests are rate-limited. Provider records are read using the server-side Firebase service account. The endpoint fails closed if the provider record is missing, disabled, expired or malformed. Grant signing uses `VIVID_DOWNLOAD_GRANT_SECRET` when configured, or a domain-separated key derived from the existing server-only Firebase service-account private key. Never place either secret in Android resources or client code.

## Firestore catalogue

Create a server-managed document at:

`offlineDownloadAuthorizations/{contentId}`

Use canonical content IDs such as `movie:550`, `tv:1399`, `tv:1399:s1` for a season pack, or `tv:1399:s1:e2` for an individual episode. The Android title screen presents a Netflix-style quality picker for a movie, selected season or selected episode; each choice resolves to its own server-managed authorization record.

Example document:

```json
{
  "enabled": true,
  "status": "active",
  "title": "Example title",
  "providerId": "licensed-provider",
  "kidsAllowed": false,
  "rightsExpiresAt": "Firestore Timestamp",
  "releases": [
    {
      "id": "1080p-web",
      "enabled": true,
      "status": "active",
      "quality": "1080p",
      "sizeBytes": 4200000000,
      "sourceType": "https",
      "sourceUrl": "https://downloads.example.org/path/title.mp4",
      "allowedHosts": ["downloads.example.org"],
      "fileName": "title-1080p.mp4",
      "mimeType": "video/mp4",
      "sha256": "64-character-lowercase-hex-checksum",
      "sourceExpiresAt": "Firestore Timestamp",
      "rightsExpiresAt": "Firestore Timestamp",
      "sourceVersion": "2026-12-01"
    }
  ]
}
```

Allowed `sourceType` values:
- `https`: one HTTPS video file; `fileName` is required.
- `magnet`: provider-authorized torrent; the Android libtorrent engine selects video files and supports individual episode selection from season packs.
- `hls`: VOD HLS manifest with stable HTTPS URL.
- `dash`: VOD DASH manifest with stable HTTPS URL.

For HLS/DASH, use stable manifest URLs without query-string or fragment bearer tokens; the Media3 download index persists the manifest URI. Live streams and DRM-protected streams requiring an offline licence are rejected by this pipeline. A future provider-specific offline DRM licence adapter must be implemented before those sources can be enabled.

Direct HTTPS, HLS and DASH releases must include a non-empty `allowedHosts` list. Magnet releases do not use an HTTP host allowlist; they must contain a valid BitTorrent v1/v2 info hash, and any supplied tracker URLs are limited to UDP, HTTP or HTTPS without embedded credentials. Direct and adaptive HTTPS sources must resolve to one of their exact approved hosts. For HLS/DASH, include every host used by manifests, media segments, audio/subtitle tracks and keys. The Android adaptive downloader validates every requested segment URI and every redirect against that exact allowlist, refuses non-HTTPS and query/fragment bearer tokens, and disables automatic cross-host redirects. Direct-file redirects are checked hop by hop. For direct HTTPS files, providers should include an optional `sha256` field containing the 64-character hexadecimal SHA-256 checksum. The authorization API includes it in the signed source identity, and Android verifies it before committing the completed file to offline storage. `sourceExpiresAt` controls signed source URL lifetime; `rightsExpiresAt` controls the maximum permitted offline rights window. Use a monotonically changed `sourceVersion` whenever the source URL, quality, file name, MIME type or host policy changes.

Kids profiles are denied unless the title document explicitly sets `kidsAllowed: true`; the profile's active session and `downloadsDisabled` policy are checked server-side. The endpoint is rate-limited per account. Firestore security rules explicitly deny client reads and writes to `offlineDownloadAuthorizations`. Only trusted server/admin tooling should publish these records. The example values above are schema documentation only, not a configured provider or real source.

## Android behaviour

- The Home, Search and title-detail actions request the available releases and show a quality picker. TV title details offer downloads for the selected season and individual episodes; each selection has its own canonical content ID and provider release list.
- Android obtains a server grant before enqueueing any direct, torrent or adaptive download.
- Torrent and direct-file resumes request a fresh grant and compare the provider source fingerprint before resuming.
- Adaptive resumes request a fresh grant and compare the stored manifest URI before resuming.
- Magnet URLs and torrent metadata/resume checkpoints are encrypted with Android Keystore AES-GCM.
- Direct-file source credentials are encrypted with Android Keystore AES-GCM.
- Adaptive manifests must be stable URLs because Media3 stores the request URI in its persistent download index; access tokens must not be embedded in that URI.
- Torrent payloads stage in app-private storage; completed selected files can be verified and copied to the user's SAF folder. Adaptive cache stays app-private.

## Important operational note

No licensed commercial movie/TV provider is configured by this contract alone. The endpoint and app integration are implemented, but download choices appear only after an authorized provider/admin publishes valid Firestore records for the relevant movie, season or episode. The client never fabricates a download option when no record exists. Do not populate this collection from scraped public indexes or third-party player iframes.
