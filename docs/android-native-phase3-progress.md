# Phase 3 — native third-party embed playback

**Branch:** `rebuild/android-native-v1`  
**PR policy:** Phase 3 stays on the same branch; all five phases are delivered in one final PR.  
**CI:** Android unit tests and development APK build passed in workflow run [47024325013](https://github.com/sensorylog/vivid-cinema/actions/runs/47024325013); Cloudflare validation passed in the same run.

## Implementation

The Android app now embeds the same provider pages used by Vivid's website instead of trying to turn their iframe pages into direct media streams.

- **Player 1** uses the existing Vivid primary provider and alternate embed routes: VidAPI, VidSrc, VidLink, EmbedWave, VidFast, ezvidapi, Embed API Stream, MoviesAPI, VidPlus and VidKing.
- **Player 2** mirrors the separate TFLIX-style secondary player choices: Bard / MoviesAPI, Xayah / VidSrc Embed, Ekko / CineSRC, Naafiri / VidFast and Ryze / VidLink.
- Both players have independent WebView instances and provider selection. Switching between them does not convert or proxy the provider's video.
- Movie and TV embed URLs follow the route patterns already used in `scripts/playback/playback-urls.js` and `scripts/playback/tflix-secondary-player.js`.
- TV playback supports season and episode selection. The selected provider receives the updated episode route.
- Provider-owned controls, quality selection, captions/subtitles and internal server choices stay inside the third-party player, as they do on the website.
- WebView JavaScript, DOM storage, media playback and third-party cookies are enabled for provider compatibility. Cleartext traffic and mixed-content loading remain disabled, and TLS certificate errors fail closed.
- The existing website player code is unchanged.

## Important provider boundary

The app opens the provider's HTTPS embed page as a WebView. It does not scrape provider internals, extract hidden stream URLs, bypass DRM, defeat provider restrictions, or claim to control playback state across a third-party origin. A provider can still reject Android WebView, block a domain, require its own cookies, or change its embed route. In that case the user can switch to another existing Vivid server.

## Verification still required

- [x] Build the development APK and run native unit tests in CI.
- Test Player 1 and Player 2 on real Android devices with representative movie and TV titles.
- Confirm each provider's current embed policies and domain behaviour. A WebView page-load event alone does not prove that the provider has started video playback.
- Check fullscreen, hardware decoding, captions, audio selection and provider-side episode navigation on device.

Background playback, downloads/offline playback, torrent handling and download queues remain Phase 4. Watch Together / Watch Rooms remain out of scope.
