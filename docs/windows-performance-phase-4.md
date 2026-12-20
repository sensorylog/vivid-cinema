# Vivid Cinema Windows x64 — Phase 4 final stability and production verification

## Scope

Phase 4 closes the four-phase Windows x64 upgrade. It is limited to stability, regression, packaging, and production-readiness verification. It does not include website or anime changes, a 32-bit build, a playback-engine rewrite, a new download engine, or unrelated refactoring.

## Evidence-led optimization decision

The repository does not yet contain comparable Windows-machine measurements for cold/warm startup, first-page readiness, navigation latency, idle/active CPU, process memory, or unpacked package size. The only recorded package baseline is the published v1.0.66 installer (221,586,561 bytes) and portable executable (204,126,001 bytes).

Accordingly, no speculative runtime optimization is being applied in Phase 4. Existing lazy initialization of the download engine and updater is preserved. Any further startup or memory optimization requires the same repeatable Windows capture protocol documented in Phase 1, followed by a measured before/after comparison.

## Stability review — source-level findings

- Preserve Electron sandboxing, context isolation, disabled Node integration, and web security settings.
- Preserve the single-instance lock and existing second-instance focus/restore behavior.
- Preserve bounded local API proxy request bodies and request timeouts.
- Preserve local-server path containment, method restrictions, CSP sourced from the canonical `_headers`, and conditional static-asset caching.
- Preserve deferred download-engine and updater initialization; do not move either onto the cold-start path without measurements.
- Preserve the three existing download engines, release identity checks, profile-owner partitioning, and stale-request guards.
- Preserve MPV native-player lifecycle/bounds handling and existing offline playback behavior.
- Do not clear user data or change cache semantics as a performance shortcut.

These are source-level review points, not a claim that every runtime scenario has been exercised on a physical Windows machine.

## Required automated verification

- Full repository unit/regression test workflow.
- Download-system and quality-check workflows.
- Windows MPV embedded-player workflow, including unpacked-app verification and staged runtime dependencies.
- Static/syntax validation and package configuration checks.
- Windows x64 NSIS and portable packaging on the supported Windows runner.
- Verify both packaged artifacts launch, reach the first app page, and shut down cleanly; verify the offline library, search, all existing download engines, and MPV playback.
- Record artifact byte sizes, app version, commit SHA, runner result, and any remaining known limitations.

## Production gate

Phase 4 is complete only when the required Windows x64 packaging/runtime checks and relevant regression workflows have passed and their evidence is recorded. A green source-level test suite alone is not a substitute for packaged Windows verification.

A production release must remain a draft until acceptance. Do not merge this PR until all four phases and the final production gate are verified.

## Current checkpoint

**Status: IN PROGRESS.** Phase 4 has begun with a source-level stability review and reconciliation of the Phase 1 status documentation. Windows-machine runtime measurements and final packaged-app acceptance remain outstanding. No unsupported performance improvement is claimed.
