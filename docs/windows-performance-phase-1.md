# Vivid Cinema Windows x64 — Phase 1 performance foundation

## Scope and guardrails

Phase 1 covers only the Windows x64 desktop runtime: cold/warm startup, first-page readiness, navigation responsiveness, process CPU/memory, and packaged installer/portable size. It does not change the playback engine, download behavior, anime, website, or 32-bit build.

No optimization is accepted on the basis of source intuition alone. Capture a repeatable baseline first, make only changes supported by that evidence, then rerun the same scenarios. Preserve all existing features and user data.

## Source-verified baseline

- Repository baseline: `main` at `e2b8499455fef66e347da34bbc0a9ee043f4d374`.
- Application version: `1.0.66`.
- Electron runtime: `45.7.0`.
- Existing startup instrumentation already marks Electron ready, window creation, first app page loaded, window ready-to-show, asset cache ready, and local server ready. Before this phase it logged only elapsed stage time.
- Existing download engine construction is deferred until a download/offline IPC operation needs it; updater module loading is also deferred until an update operation/check needs it. These are existing optimizations and are not to be rewritten without new evidence.
- The app already has a versioned asset-cache marker. Cache invalidation is a startup cost and must be measured; do not clear user data or change cache semantics casually.
- Existing Electron security settings (sandbox, context isolation, disabled Node integration and web security) must remain unchanged.

## Published package baseline

Latest published Windows release inspected: `v1.0.66` (2026-12-16).

| Artifact | Exact bytes | MiB |
| --- | ---: | ---: |
| NSIS installer | 221,586,561 | 211.32 |
| Portable executable | 204,126,001 | 194.67 |

These are release download sizes, not the unpacked application size. Future comparisons must use the same artifact type and packaging configuration.

## Runtime baseline status

| Measurement | Baseline |
| --- | --- |
| Cold launch to window ready | Not yet captured on Windows |
| Cold launch to first app page loaded | Not yet captured on Windows |
| Warm launch | Not yet captured on Windows |
| Home first render / usable | Not yet captured on Windows |
| Route navigation latency | Not yet captured on Windows |
| CPU and memory by Electron process | Not yet captured on Windows |
| Unpacked app size | Not yet captured |
| Installer / portable size | Recorded above |

No runtime speed, memory, CPU, or package-size improvement is claimed at this checkpoint.

## Opt-in startup process diagnostics

The Windows main process now emits an additional process snapshot at each existing startup milestone when explicitly enabled. It uses Electron's process metrics to report process type, CPU percentage, working-set MiB, and private-memory MiB. It is disabled by default and does not log page URLs, titles, account data, or network payloads.

Run from PowerShell on the Windows machine being benchmarked:

```powershell
$env:VIVID_PERF_DIAGNOSTICS = "1"
& "C:\Path\To\Vivid Cinema.exe" 2>&1 | Tee-Object .\vivid-startup-baseline.log
Remove-Item Env:VIVID_PERF_DIAGNOSTICS
```

Alternatively, launch with the `--vivid-perf` switch. Keep the log local; it is diagnostic output, not an upload.

## Repeatable capture protocol

Use the same Windows PC, app build, display resolution/scaling, power mode, network, and test route for before/after runs.

1. Perform five cold launches (fully exit Vivid between runs); record window-ready and first-app-page-loaded timings.
2. Perform five warm launches using the same installed build.
3. On each run, record Home readiness and navigation to the same three representative routes. Use a stopwatch or an automated repeatable trace; do not estimate from memory.
4. Capture CPU and memory for the full Vivid process tree at launch, 15 seconds idle, and after the same navigation/scroll script. Record main, renderer, GPU and utility processes separately.
5. Record installer and portable exact byte sizes, plus unpacked app size if available.
6. Report median and p95 where the sample size supports it. Keep cold and warm results separate.
7. Record OS build, CPU, RAM, display scale, power mode, app version, commit SHA and cache state.

The opt-in startup log supplies stage timings and per-process snapshots at those milestones. It does not replace the idle/navigation measurements. Do not claim those measurements from the startup log alone.

## Phase 1 completion gate

- A complete baseline has been captured on Windows for all runtime metrics above.
- Each code/package change has a documented bottleneck and an equivalent before/after measurement.
- Target metrics show a meaningful measured improvement; other tracked metrics show no material regression.
- Security settings, user data, playback, offline downloads and existing app functionality remain intact.
- Targeted tests, syntax checks, full regression checks and the Windows x64 package build pass.
- Version and asset-cache version changes are made only after the accepted implementation is validated. A cache version change must not delete user data.
- Publish/release evidence is recorded before Phase 1 is marked complete.

**Status: COMPLETE as a measurement/profiling foundation only.** This phase adds opt-in instrumentation and records the published package baseline. The Windows runtime baseline and any measurement-led runtime optimization remain outstanding and are carried into the final Phase 4 production-verification gate. No runtime speed, memory, CPU, or package-size improvement is claimed.
