# Vivid Cinema Windows 1.0.52 recovery audit

Date: 2026-12-10
Scope: Windows x64 desktop app, release 1.0.51 regression review and 1.0.52 recovery.

## Confirmed architecture

- The Windows app is an Electron application with a bundled local web interface served from a stable localhost origin.
- The main window loads the bundled `home.html` first. Cloudflare Pages is the API/service origin, not the primary UI. The UI intentionally shares its HTML/CSS with the website, but it is served from the installed app's local files.
- The visible UI intentionally shares HTML/CSS with the website; native capabilities are supplied by the Electron preload bridge and main process.
- The native MPV player, FFmpeg/FFprobe, aria2, libtorrent worker and WebTorrent fallback remain part of the desktop feature set.

## Confirmed regressions and fixes in this branch

1. **Movie downloads:** the title page was mixing the native search bridge with a hosted Gopeed/browser download path. The Windows flow now sets the active account/profile owner and uses the native download engine for search and start.
2. **Profile-scoped downloads:** owner changes are serialized so rapid profile changes cannot race native engine ownership.
3. **Local API routes:** the local server proxy now covers the relative Cloudflare routes used by Anime Premium playback, AI and African Stories submissions, in addition to the existing membership routes.
4. **No silent website fallback:** If bundled local pages fail, the app shows a recovery screen instead of silently presenting the hosted website. Internal Cloudflare page links are mapped back to the bundled local route. Native IPC is restricted to the localhost app origin.
5. **Low-end rendering:** the legacy profile explicitly preserves document scrolling and removes costly backdrop blur, view transitions and hover transforms on constrained hardware.
6. **Packaging:** the x64 app excludes the unused 32-bit FFprobe binary and native-player source archives. The MPV staging script removes upstream docs and installer helpers, and the aria2 staging script removes its duplicate nested executable.
7. **Release gate:** the Windows workflow runs the complete application test suite before packaging and measures the unpacked app only after both native download engines have been staged.

## Size findings

- The published 1.0.51 Setup installer is about 419.1 MB decimal; Portable is about 418.8 MB decimal.
- A prior build log reported 1,252.3 MiB unpacked, but that measurement was taken before the native download engines were staged. It was not the final complete installed footprint.
- The MPV runtime was 123.4 MiB, of which `mpv.exe` was 117.54 MiB.
- The build log showed the 32-bit and x64 FFprobe binaries being signed for an x64-only application.
- The build log showed a second 5.39 MiB aria2 executable nested in the extracted archive.
- The build creates a separate native-player source ZIP for the GitHub release. It should not be bundled into the installed app.

The updated Windows package verification now checks the exclusions and prints the largest packaged files after all runtime engines are present. No final size reduction is claimed until that build completes.

## Performance findings

- Home content remains behind Firebase authentication and any required PIN-session verification. Ordinary catalogue pages now use the signed profileId/isKids/profileSessionId claims and skip the full household-profile list request; My Downloads, Account, Parent Controls and Kids-policy pages still fetch the full summary. This removes a redundant network request from common navigation without weakening PIN-session validation.
- The app already lazy-initializes the download engine and defers some Home effects. The My Downloads page previously processed the pending title request before profile ownership was initialized; that ordering is corrected.
- The legacy rendering profile was too narrow for a low-end Windows target. The new CSS profile removes expensive blur/compositing and preserves page scrolling. My Downloads no longer sets `document.body.inert` during profile initialization (which blocked interaction and scrolling); download actions are gated individually until the correct profile owner is ready.
- Actual frame rate, memory usage and page-transition latency still need runtime validation on a low-end PC; source-level tests alone cannot prove those measurements.

## Product switch requiring owner confirmation

`KIDS_MODE_ENABLED` is explicitly false in the app shell, profile selector and account UI. The switch was introduced by PR #583 ("temporarily disable Kids Mode and profile avatars") after 1.0.49; it is a deliberate temporary product pause, not a missing installer asset. This branch does not change it without confirmation because it affects parental-control and household behaviour.

## Test exclusion carried forward

- The repeatedly failing cross-engine seeded-torrent recovery integration remains skipped, as previously requested. It must not be re-enabled as part of this release.
- Native engine compilation, unit/regression checks, the single-engine local seeded-torrent test, FFmpeg/MPV checks and adapter checks remain enabled.

## Release acceptance checklist

- [ ] Full `npm test` suite passes.
- [ ] Windows package verification passes after both download engines are staged.
- [ ] Home, Discover, title details, Watch, Library and My Downloads navigate and scroll.
- [ ] Movie/episode search and download use the native engine and appear under the correct account/profile.
- [ ] Both streaming players and the MPV native player work.
- [ ] Anime Premium playback and membership APIs work from the bundled local UI.
- [ ] Offline library, local file playback and resume positions work.
- [ ] Installer and portable executable launch without silently switching to the hosted website.
- [ ] Low-end PC runtime test confirms acceptable page opening, scrolling and memory use.
