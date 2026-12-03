# Phase 3 — native playback

**Branch:** `rebuild/android-native-v1`  
**PR policy:** Phase 3 remains on the same branch; all five phases are delivered in one final PR.

## Implemented foundation

- AndroidX Media3 ExoPlayer is used for native playback; no WebView is used as the player surface.
- Media3 source factory handles supported progressive media, HLS and DASH based on stream MIME type/URL.
- Playback screen has native transport controls, Server 1/Server 2 switching, retry, subtitle enable/disable, playback speed and useful error messaging.
- Each source request carries the signed-in Firebase ID token and Firebase App Check token.
- The source response is restricted to HTTPS URLs on an explicit exact-host allowlist. Redirects across protocols are disabled.
- Subtitle tracks are accepted only from HTTPS hosts on the same allowlist.
- The resolver response can provide a media MIME type and a small allowlist of request headers (User-Agent, Referer, Origin).

## Required resolver contract

The app deliberately does not convert third-party iframe/embed URLs into media URLs, scrape provider pages, bypass DRM, or assume an embed page is a playable HLS/DASH/file stream. The two existing website player stacks are cross-origin iframe/embed integrations; Media3 cannot decode those HTML player pages.

The native app calls the configured HTTPS `VIVID_NATIVE_PLAYBACK_RESOLVER_URL` with Firebase ID token, App Check token, and:

```json
{
  "tmdbId": 123,
  "mediaType": "movie",
  "title": "Title",
  "server": "primary",
  "season": null,
  "episode": null
}
```

Expected JSON response:

```json
{
  "url": "https://approved-media-host.example/path/master.m3u8",
  "mimeType": "application/x-mpegURL",
  "title": "Title",
  "headers": {},
  "subtitles": [
    {"url": "https://approved-media-host.example/subtitles/en.vtt", "language": "en", "label": "English", "mimeType": "text/vtt"}
  ]
}
```

The resolver must validate the user's entitlement/profile policy and the source's distribution rights before returning a playable stream. It must implement both `primary` and `secondary` server adapters using the actual Vivid server configuration. It must not return iframe URLs, scrape embeds, proxy DRM-protected streams, or weaken provider controls.

## Activation/configuration

- Set Gradle property/environment variable `VIVID_NATIVE_PLAYBACK_RESOLVER_URL` to the HTTPS Cloudflare endpoint.
- Set `VIVID_NATIVE_PLAYBACK_ALLOWED_HOSTS` to a comma-separated exact host allowlist for media and subtitle resources.
- Configure Cloudflare App Check validation for native playback requests, matching the existing native API convention.
- Verify both server adapters with known titles and TV episodes before declaring provider parity.

## Boundaries

- Existing website players and their source selection remain untouched.
- The native player can only play direct authorized media URLs returned by the trusted resolver. Embed-only providers are not falsely reported as native-compatible.
- Background playback, downloads/offline HLS/DASH, torrent handling and queue management remain Phase 4.
- Watch Together / Watch Rooms remain out of scope.
