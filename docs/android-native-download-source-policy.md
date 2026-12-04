# Android download discovery and transfer contract

**Status:** Device-local torrent discovery is the Android title-download path. It does not require Vivid sign-in, a Vivid profile, or a server-issued download grant.

## 1. User flow

1. The user opens a movie or series title in Vivid.
2. The user taps Download and then Search download links.
3. Vivid searches its configured public torrent-index adapters using the title and available TMDB/IMDb identity.
4. Vivid displays the matching release qualities and sizes.
5. The user selects a release; Android hands that selected magnet to the native libtorrent transfer manager.
6. The transfer appears in My Downloads and can be watched inside Vivid after completion.

The torrent queue is device-local (device-local). Account/profile restoration must never block discovery or starting a locally discovered transfer.

## 2. Discovery behaviour

- Discovery is separate from the libtorrent transfer engine.
- Search the selected movie/TV category using the title, and use the TMDB external IMDb ID when available for providers that require it.
- Keep provider failures separate from an empty successful search. Report which providers responded and whether a provider request failed.
- Do not discard a valid magnet solely because a provider reports zero or unknown seed/peer counts.
- A series-level title-page search has no season selected. It must return matching series releases and season packs; apply strict season/episode matching only after the user selects those dimensions.
- Keep results in memory until the user selects one. Expired search-result IDs must fail clearly and require a fresh search.

## 3. Transfer and storage

- The user-selected magnet is passed to libtorrent4j only after basic URI validation.
- Validate torrent metadata, file paths, file sizes, storage availability and selected file indices before writing.
- Keep torrent data in app-private storage for random access and resume support. SAF export is a separate copy operation.
- Encrypt persisted source and resume metadata with Android Keystore AES-GCM.
- Persist progress and fast-resume data; support pause, resume, cancel, delete and process recreation.
- Default to selecting video payloads and excluding samples/artwork/non-video extras once metadata arrives.
- Keep the download queue device-local. Signing in or switching a Vivid profile must not orphan or hide these transfers.

## 4. Source boundaries

- Do not silently turn a playback iframe URL, DRM stream, or ordinary watch URL into a download.
- Do not bypass DRM, paywalls, account controls, or provider access controls.
- Public-index search is a user-initiated discovery action, not a guarantee that a result is available, healthy, complete, or lawful in every region. Users are responsible for downloading only content they are entitled to keep.
- If a provider returns no usable magnet, explain that condition instead of showing a generic empty result.

## 5. Acceptance

- Verify movie searches, series-level searches, selected-season searches and selected-episode searches.
- Verify provider errors, empty results, missing magnet links and expired selection IDs produce distinct messages.
- Verify no Vivid sign-in/profile is needed to search or start a device-local torrent.
- Verify a selected result appears in My Downloads and completes a seeded fixture transfer.
- Verify pause/resume, process death, reboot recovery, SAF export and offline playback on a physical Android device.
