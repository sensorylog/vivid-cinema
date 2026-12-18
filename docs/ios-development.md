# Vivid Cinema iOS — implementation foundation

## Product decisions

- Preserve the current Vivid Cinema product, visual identity, navigation model, catalogue, account experience, and existing page layouts.
- Do not create a replacement iOS interface or fork the product into a different design.
- Use the existing static application bundle as the starting UI, hosted locally inside the Capacitor iOS shell.
- Add iOS-native capabilities selectively through Swift/Capacitor plugins when a real platform capability or quality improvement requires them.
- Keep Android and Windows release paths independent.

## Repository baseline inspected

- Capacitor Core and CLI are already on 8.5.3.
- Android is already a generated Capacitor project; custom Android Java sources are maintained separately under `native/android/`.
- `capacitor.config.json` points the app at the shared `dist/` output.
- `npm run build:static` creates the local application bundle.
- The existing `cap:sync` script is Android-only (`cap sync android`).
- No committed iOS native project or iOS-specific native plugin source was present on the inspected main branch.
- Firebase Authentication, Firestore, Firebase AI Logic, App Check, and the existing Cloudflare Pages APIs remain the shared service layer.

## First cloud build

The `Vivid Cinema iOS Build` GitHub Actions workflow:

1. Runs on a hosted macOS runner; no MacBook is required locally.
2. Installs the repository's pinned dependencies.
3. Installs the matching Capacitor iOS 8.5.3 platform package in the runner without changing the repository lockfile.
4. Builds the existing static Vivid Cinema application.
5. Generates/synchronizes the Capacitor iOS project.
6. Compiles an unsigned iOS Simulator app with Xcode.
7. Uploads the simulator app as a short-lived workflow artifact.

This is deliberately an **unsigned simulator build**, not a device-installable IPA. It validates the web bundle + Capacitor iOS integration without pretending that signing or physical-device installation is configured.

## Apple signing and distribution gate

The owner currently has an Apple Account but does not have a paid Apple Developer Program membership.

A physical iPhone Ad Hoc install requires, at minimum:

- Active Apple Developer Program membership.
- A registered iPhone UDID.
- An iOS App ID / bundle identifier.
- An Apple distribution certificate and an Ad Hoc provisioning profile containing that device.
- Secure CI signing configuration.

Apple currently lists the standard Apple Developer Program at USD $99 per membership year (regional pricing may differ). Ad Hoc profiles require a distribution certificate and registered devices. See:

- https://developer.apple.com/help/account/membership/program-enrollment/
- https://developer.apple.com/help/account/devices/devices-overview/
- https://developer.apple.com/help/account/provisioning-profiles/create-an-ad-hoc-provisioning-profile

Until those prerequisites are available, the project can be developed and simulator-built, but it cannot honestly produce a signed Ad Hoc IPA for installation on the owner's iPhone. Do not use enterprise certificates, borrowed signing identities, leaked certificates, or profile-installation tricks to bypass Apple's distribution rules.

## Native quality work still required

The first simulator build is only a foundation. Before calling the app iPhone-ready, implement and test:

- iOS safe-area and status-bar behavior across the existing screens.
- Keyboard, focus, scroll, back-navigation, and gesture behavior.
- WKWebView media playback, inline/fullscreen transitions, AirPlay/PiP feasibility, and provider compatibility.
- Authentication redirect/deep-link handling and persistent session behavior.
- Native file/download handling with iOS sandbox constraints; background transfer behavior must be designed around Apple's APIs.
- Offline library and storage quotas/eviction behavior.
- Push notifications only after APNs capability and credentials are configured.
- Accessibility, Dynamic Type strategy, reduced motion, memory use, and older supported iPhone performance.
- Physical-device acceptance tests; simulator success is not proof of streaming/provider compatibility.

## Architecture guardrails

- Keep the existing Vivid Cinema interface and shared web application as the product source of truth.
- Avoid a second catalogue, second account system, or duplicated business logic.
- Keep iOS-specific code under a dedicated native iOS area (for example `native/ios/`) and expose only narrow Capacitor plugin APIs to the shared app.
- Do not add iOS-specific behavior to Android or Windows release workflows.
- Do not introduce a second visual design system. Any iPhone-specific polish should refine the current Vivid design rather than replace it.
