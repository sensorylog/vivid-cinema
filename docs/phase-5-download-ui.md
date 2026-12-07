# Phase 5 — Vivid download experience

**Status:** Source implementation complete; automated regression coverage is green. Real-device visual QA remains an owner-side check before production rollout.

## Visual direction

The supplied mobile references informed a cinematic, premium Vivid identity: artwork-led layout, layered glass, restrained violet/cyan lighting, strong typography, and clear release information. This is a web-native Liquid Glass treatment using browser-supported materials, not Apple's private/native UI framework.

## Delivered

- Title artwork forms a cinematic hero backdrop with integrated title and readable gradients.
- Layered translucent surfaces use backdrop blur/saturation, fine highlights, ambient color, subtle sheen, and restrained entrance motion.
- Narrow screens use a bottom-sheet layout with safe-area spacing; larger screens use a centered glass panel.
- Release cards show the actual release title and compact quality, size, format, and direct-source chips.
- Circular download actions have distinct preparing, starting, completed, and retry states.
- Release sorting supports best quality and largest known file size.
- Progress shows percentage and measured transfer speed when available; verification and ready states are named separately. No estimated time is invented.
- Cancellation and error feedback restore a usable retry action.
- TV selection remains season plus one episode; the existing Gopeed-backed transfer path is unchanged.
- Escape closes the dialog, Tab navigation is contained within it, and focus returns to the control that opened it.
- Light theme, reduced-motion, and reduced-transparency fallbacks are included.
- Automated regression tests cover the visual layer, responsive behavior, sorting, keyboard behavior, progress accessibility, and download action states.
- CI pull-request path filters include the title page and both download stylesheets so UI-only changes cannot bypass this test workflow.

## Owner-side visual checks

- Inspect on real Android viewport sizes and desktop browsers.
- Check long release titles, missing sizes, unknown formats, empty/error search states, and TV season/episode selection.
- Check scrolling, keyboard focus, close behavior, and reduced-effects modes on actual browsers.
- Review contrast and performance on low-end mobile devices.

These are visual acceptance checks, not blockers for the source-level phase completion. They should be completed before enabling the download service for production traffic.

## Non-goals

- No change to Gopeed transfer behavior or Phase 4 host acceptance.
- No new visitor accounts, authorization prompts, source approval, folder picker, or download dashboard.
- No deployment or Cloudflare configuration change.
