# App loading and performance

This is a targeted performance pass. It keeps the current Electron + static web app + service-worker architecture, existing APIs, player, account flow, and offline behavior.

## What the audit found

- The Electron main process eagerly loaded WebTorrent/torrent-search, FFmpeg/FFprobe, and electron-updater before the first window was created. Those systems are not needed to display the Home page.
- The Home document loaded Google Fonts and Bootstrap Icons as render-blocking stylesheets, even though text/system-font fallbacks are usable for first paint.
- Ambient animation, the hero trailer module, and the PWA module were also started directly from Home. The app shell already schedules PWA registration and other background modules after the first frame, so the direct PWA import duplicated that work.

## Changes

- Download/torrent dependencies are now required and constructed only when a download-library IPC action first needs them.
- FFmpeg/FFprobe and the local HLS transcode server are loaded and started only when the user opens a local or downloaded video.
- electron-updater is loaded on the existing delayed update-check path, rather than during process startup. Update checks still begin on the existing schedule.
- The main process can emit opt-in startup timings with VIVID_PERF_DIAGNOSTICS=1 or the --vivid-perf command-line switch. The timings are local console diagnostics only; they do not collect or transmit user data.
- Home's font stylesheet, icon stylesheet, ambient effects, and trailer billboard are scheduled after the first animation frame and browser idle time. The text labels and system font fallbacks keep the page usable while those resources load.
- The deferred ambient-art module checks the already-rendered trending rail as well as listening for the normal trending event, so it does not miss data when it starts later.
- The service-worker shell cache is incremented whenever the new loader is added.

These choices follow Electron's official [performance guidance](https://www.electronjs.org/docs/latest/tutorial/performance): measure first, defer expensive module loading, keep the main process responsive, and schedule low-priority renderer work during idle time.

## Phase 4 targeted work

- Home's ambient artwork carousel now runs only while its artwork is in the viewport and the document is visible. It stops its interval when the art scrolls offscreen, the tab is hidden, reduced motion is requested, or the low-end performance profile is active.
- Newsroom refreshes now use a single-flight guard and a short cooldown, so the five-minute timer and tab-visibility event cannot trigger overlapping or rapid duplicate fetches. Manual retry bypasses the cooldown.
- The Windows workflow runs the performance regression tests alongside the desktop download and native-player tests. These checks protect the scheduling behaviour; they are not substitutes for real CPU, memory, GPU or paint measurements.

## Measurement, not guesswork

Use the same device, network, account state, and cache state before and after a change. Compare cold start and warm start separately.

For the Windows app, collect the opt-in startup log and inspect these stages:
- Electron ready
- Local app server ready
- Window ready to show
- First local/hosted app document loaded

For the web renderer, use Chromium DevTools Performance and Network panels. Record:
- First Contentful Paint and Largest Contentful Paint
- Interaction to Next Paint and Cumulative Layout Shift
- Main-thread scripting and style/layout time
- Number and size of requests before the first useful screen
- Long tasks, memory use, and CPU while the Home page settles

Use Lighthouse/PageSpeed for hosted web-page comparisons and Electron DevTools for the packaged Windows app. Do not treat a synthetic score as proof that offline playback, account restore, or navigation still works; keep the functional regression suite and Windows packaging checks in the release gate.

## Guardrails

- Do not remove shelves, recommendation logic, account sync, trailer playback, icons, fonts, PWA registration, or offline functionality to improve a score.
- Do not preload the full catalogue or all poster images. Keep lazy images and near-viewport shelf loading.
- Do not shorten data-cache lifetimes or weaken cache validation just to reduce request counts.
- Do not disable security features, sandboxing, context isolation, update verification, or media validation.
- Keep visual enhancements; schedule them after first paint instead of deleting them.
- Any further CSS consolidation, font self-hosting, route-level code splitting, or cache-policy changes should be driven by recorded waterfall/profile data and visual/regression tests.


## Phase 5: opt-in baseline diagnostics

Before making another broad optimization, the app now has a local-only measurement snapshot. Add `?vividPerf=1` to a page URL to enable it for that page load. It reports on page hide or after 15 seconds:

- DOM interactive, DOMContentLoaded and load-event timings
- First Paint and First Contentful Paint, when supported
- Largest Contentful Paint and long-task count/duration, when supported
- Resource count, aggregate transfer bytes and aggregate request duration
- JavaScript heap use/limit when Chromium exposes those values

The snapshot is printed only to the local developer console. It does not transmit data and deliberately excludes URLs, page text, titles, account details and media names. Unsupported browser metrics are omitted or reported as null. This is a measurement aid, not a replacement for DevTools traces or a physical-device comparison.

For a useful Phase 5 comparison, capture the same route twice on the same Windows machine: once with a cold cache and once warm, with diagnostics enabled. Compare Home, My Downloads and Watch separately. Only optimize a subsystem when its trace shows repeatable CPU, scripting, layout, memory or transfer cost; keep the functional regression suite green.


## Phase 6: title first paint and Windows download reliability (1.0.53)

### Website title route
- Start lightweight TMDB title metadata and active-profile policy restoration together. The title still waits for the policy result before rendering, and the authorization check re-reads the active profile after warm-up so a profile switch cannot reuse stale policy.
- Preload the title backdrop and give the poster high fetch priority with asynchronous decoding.
- Module-preload the title entry module so the browser can discover the route code earlier.
- Skip the ambient poster collage on title pages. The page already has its own full-bleed artwork, so the extra document-wide image scan, observer, and rotation timer add work without useful content.

### Windows download engine
- Fix the fallback deduplication key for provider results that omit both an info hash and magnet URI. The provider label is initialized before it is used in the key, preventing the reported ReferenceError.
- Add a regression test that covers duplicate rows from one provider and same-title rows from distinct providers when both hash and magnet are absent.
- Keep the libtorrent → aria2 → WebTorrent fallback path, trusted search-result validation, profile-scoped storage, download recovery, and both offline playback paths intact.

### Low-end hardware and release constraints
- The existing constrained-device profile remains enabled: two-core/low-memory devices use the lighter visual stylesheet, and Electron continues to defer download, transcode, and updater dependencies until needed.
- The Windows build remains x64. Electron 45 does not ship 32-bit Windows binaries; this release does not claim x86 compatibility.
- This is a source-level optimization pass. Real-device LCP/INP, CPU/RAM, cold-start, and download throughput comparisons still need to be captured on the deployed website and a physical low-end Windows PC.

### Native MPV player startup reliability
- Launch MPV in one-shot idle mode with its private named-pipe IPC endpoint first; only send the selected media path through `loadfile` after the pipe is connected and property observers are registered. One-shot idle keeps the process alive for startup handoff but still lets it exit after the media session ends.
- This prevents a failed/unsupported media open or very fast exit from racing Vivid's IPC connection and being misreported as an IPC-startup failure.
- Capture a bounded tail of MPV stderr and include the process exit code/signal in startup errors, rather than discarding all child-process output.
- Clean up the MPV process if IPC setup or the initial media-load command fails.
- Windows CI must exercise the real staged MPV binary: launch, decode a generated video, enumerate audio/video tracks, and verify playback controls before packaging.
