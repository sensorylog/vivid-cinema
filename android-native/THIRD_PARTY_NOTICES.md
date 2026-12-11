# Third-party notices

## Reikai Android download engine

Vivid Cinema Android incorporates and adapts the Media3 download implementation from [Reikai](https://github.com/raman-codes-6368/Reikai), including the persistent download manager/cache approach, adaptive HLS/DASH manifest selection, and foreground download-service pattern.

- Upstream project: Reikai
- Upstream repository: https://github.com/raman-codes-6368/Reikai
- Upstream license: GNU General Public License v3.0 (GPL-3.0); see [the included license](third_party/reikai/LICENSE).
- Adapted for Vivid Cinema Android with permission reported by the user from the repository owner.
- Vivid integration files: `VividDownloadStore.kt`, `VividDownloadService.kt`, and the Vivid downloads UI/repository adapter.

The Vivid integration removes Reikai-specific app models and source plugins, and connects the transfer engine to Vivid's profile-bound offline authorization. Preserve upstream notices and the permission record when distributing builds.

## Media3

Vivid uses AndroidX Media3 libraries for playback and offline downloading. See the dependency declarations in `android-native/gradle/libs.versions.toml` and the upstream AndroidX Media3 license notices distributed with those artifacts.
