# Vivid Cinema iPhone Experience — Phase 2 Design

## Intent
Make the existing Vivid Cinema experience behave and feel correctly inside the Capacitor iOS app, preserving its current identity, information architecture, catalogue, navigation, and familiar workflows. The goal is reliable iPhone presentation and interaction rather than a parallel iOS-only redesign.

## Scope
- Detect a genuine Capacitor iOS runtime separately from Safari's installed-PWA mode.
- Apply the existing native app shell consistently on iOS, including safe-area-aware layout, touch behavior, focus visibility, reduced-motion support, and existing player fullscreen layout.
- Keep browser, Android, and Windows behavior unchanged.
- Add regression coverage and run the existing static build and iOS Simulator workflow.
- Continue screen-by-screen iPhone refinement in subsequent Phase 2 increments for Home, Search/Discover, Details, Library, Account/Profiles/Settings, and Watch.

## Approaches
1. **Extend the existing shared Capacitor shell (chosen):** detect the native iOS platform in app-shell.js and activate the existing native classes/styles. This preserves the shared UI and avoids duplicated screen implementations.
2. Create a separate SwiftUI screen layer: rejected because it duplicates navigation and product logic and conflicts with the requirement to preserve the current interface.
3. Treat iOS as Safari standalone: rejected because Capacitor's native WKWebView is not necessarily in display-mode standalone and does not expose navigator.standalone.

## Constraints and non-goals
- Canonical bundle ID remains com.vividcinema.app.
- Do not change Android or Windows release behavior.
- Do not add a new UI framework or parallel design system.
- Do not claim physical-device acceptance from a simulator build.
- Native iOS edge-swipe back remains system-owned; do not add a competing custom gesture.
- Apple signing and device installation remain outside this phase until membership and device registration are available.

## Implementation decisions
- Use Capacitor's isNativePlatform() and getPlatform() APIs; only platform === 'ios' receives iOS-specific runtime classes.
- Keep CSS additive and scoped to html.vivid-native-app / html.vivid-ios-native.
- Keep the current Vivid page layouts and existing shared navigation implementation.
- Add a focused Node test for runtime detection contracts and native-only CSS scoping.
