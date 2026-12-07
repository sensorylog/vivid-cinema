# Phase 5 — Vivid download experience

**Status:** First implementation pass in progress. This is a web-native Liquid Glass treatment, not Apple's private/native UI framework. It uses browser-supported material effects with accessible fallbacks.

## Visual direction

Use the supplied mobile references as inspiration, not as a pixel-for-pixel copy. The target is a cinematic, premium Vivid identity: artwork-led, layered glass, restrained violet/cyan light, strong typography, and clear release information.

## Implemented in the first pass

- Title artwork is used as the modal's cinematic hero backdrop, with a readable gradient and integrated title.
- The dialog uses layered translucent surfaces, backdrop blur/saturation, fine highlights, ambient color, subtle sheen, and a soft entrance motion.
- On narrow screens the dialog becomes a bottom sheet with safe-area spacing; on larger screens it remains a centered glass panel.
- Release cards show the actual release title and compact quality, size, format, and direct-source chips.
- The download action is a compact circular icon control with distinct preparing, starting, completed, and retry states.
- Release sorting supports best quality and largest known file size.
- TV selection remains season plus one episode; movie and episode tasks continue using the same Gopeed-backed service.
- Escape closes the dialog, Tab navigation is contained within it, and focus returns to the control that opened it.
- Light theme, reduced-motion, and reduced-transparency fallbacks are included.
- Regression coverage verifies the Liquid Glass layer, responsive behavior, sorting, keyboard behavior, and state controls.

## Remaining Phase 5 work

- Visual QA on real Android viewport sizes and desktop.
- Refine live progress presentation, speed, estimated completion where reliable, and queue/verification states without inventing metrics.
- Ensure long release titles, missing sizes, unknown formats, and empty/error search states remain elegant.
- Check scrolling, keyboard focus, close behavior, and reduced-effects modes on actual browsers.
- Review contrast and performance on low-end mobile devices; keep the effect lightweight and avoid expensive continuous animation.
- Final polish after browser screenshots and CI review.

## Non-goals

- No change to Gopeed transfer behavior or Phase 4 host acceptance.
- No new visitor accounts, authorization prompts, source approval, folder picker, or download dashboard.
- No merge, deployment, or pull request until the agreed phase workflow is complete.
