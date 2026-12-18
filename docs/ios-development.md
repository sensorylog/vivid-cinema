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

## Product-quality contract — applies to every phase

Every phase must be delivered as a complete, internally consistent increment. A phase is not complete when code merely compiles. It is complete only when its scope is implemented, integrated, tested, documented, and its acceptance criteria pass. Do not defer known defects, visual polish, accessibility, responsive behavior, or device-class handling to a later phase. Later phases add capabilities; they are not cleanup phases for earlier work.

### Preserve the Vivid product

- The existing Vivid Cinema interface, information architecture, brand identity, content hierarchy, and familiar workflows are the source of truth.
- Do not replace the product with a generic streaming template or invent a parallel iOS-only product.
- Keep the interface recognizable. Make only deliberate iPhone-specific refinements that improve usability and native fit.
- Do not add large blocks of explanatory copy, excessive labels, redundant controls, or decorative clutter.
- Prefer cinematic artwork, concise labels, clear hierarchy, restrained typography, generous intentional spacing, and controls that are visible when useful.
- Every screen must have considered loading, empty, error, offline, and success states. No raw debug text, placeholder content, broken image boxes, or unfinished controls.

### iPhone-first layout and system integration from the first screen

- Use safe-area-aware layout throughout. Never position essential content or controls under the status bar, Dynamic Island, camera/sensor housing, home indicator, or rounded screen corners.
- Support the range of iPhone layouts rather than a single hard-coded screen size: Dynamic Island and notch devices, older notchless/home-button devices where supported, and current edge-to-edge displays.
- Respect portrait and landscape behavior, display zoom where practical, keyboard presentation, system bars, home indicator, and interactive dismissal.
- Use supported safe-area APIs/insets rather than device-model detection or hard-coded notch offsets.
- Validate light/dark system appearance policy consistently with Vivid's established visual identity; avoid accidental white flashes or mismatched system chrome.
- Support Dynamic Type and VoiceOver without breaking the visual hierarchy. Respect Reduce Motion and other relevant accessibility settings.
- Use native-feeling touch targets, gestures, focus, back navigation, haptics only where appropriate, and system permission prompts with clear context.
- Avoid web scroll traps, nested-scroll conflicts, accidental overscroll, layout jumps, and keyboard-covered inputs.

### Premium streaming-app interaction standard

- The app should feel quiet, focused, cinematic, and immediate—not like a website squeezed into a phone.
- Prioritize poster/backdrop quality, stable image aspect ratios, deliberate cropping, and progressive loading that does not cause layout shifts.
- Motion must be purposeful, brief, consistent, and smooth. Avoid gratuitous animation and transitions that delay interaction.
- Keep navigation predictable and shallow. Make primary actions obvious and secondary actions unobtrusive.
- Playback must have robust loading, buffering, retry, subtitle/audio selection where supported, orientation, fullscreen, and recovery behavior.
- Do not claim provider compatibility, AirPlay, Picture in Picture, background playback, or offline support until verified on real iPhones and against the relevant provider restrictions.
- Network failures, expired sessions, unsupported media, and unavailable content must produce clear, calm recovery states.

### Performance and reliability budgets

- Avoid blocking the main thread and avoid expensive work during initial launch.
- Bundle the required app shell locally; load remote catalogue and media data progressively.
- Prevent unnecessary full-page reloads, repeated initialization, duplicate listeners, unbounded caches, and large synchronous parsing.
- Reserve image dimensions, use appropriately sized responsive assets, lazy-load below-the-fold artwork, and cancel obsolete requests.
- Measure cold launch, warm launch, first useful content, navigation responsiveness, scroll smoothness, memory use, and playback startup on representative physical iPhones.
- Set and record measurable budgets before feature implementation; regressions beyond an agreed budget block phase acceptance.
- Treat crashes, data loss, broken authentication, inaccessible primary controls, and playback failures as release blockers.

### Phase gates — no deferred cleanup

**Phase 1 — Native foundation and existing-product parity**
- Generate and maintain a reproducible Capacitor iOS project using the repository's pinned platform version.
- Keep the current Vivid web bundle and product flows intact; configure iOS-specific app identity, icons, launch experience, orientation, status bar, safe areas, and native navigation integration.
- Implement the shared app shell with polished launch, loading, error, offline, and authentication states.
- Verify the main existing Vivid screens on iPhone-sized simulator configurations, including notch/Dynamic Island and home-indicator safe areas.
- Produce a successful simulator build and an acceptance report. No placeholder screens or unimplemented primary navigation.

**Phase 2 — Complete iPhone experience**
- Finish the existing Vivid interface's iPhone layout and interactions, including catalogue, search, details, account/profile, settings, and all currently supported primary flows.
- Establish the final visual hierarchy, concise copy, artwork treatment, typography, spacing, transitions, touch targets, accessibility, and empty/error states.
- Verify all supported screen classes and orientations. Fix defects within this phase, not in a later polish phase.
- Produce a successful simulator build and a screen-by-screen acceptance report.

**Phase 3 — Native media and device capabilities**
- Implement and verify the agreed playback integration, media lifecycle, audio/subtitle selection where supported, fullscreen/orientation behavior, authentication callbacks, download handling, offline library, and native permissions.
- Respect iOS sandboxing, background execution limits, storage quotas, and streaming-provider terms. Clearly distinguish unsupported capabilities instead of presenting fake controls.
- Test interruptions, network changes, low storage, app suspension/resume, expired sessions, and playback recovery.
- Produce a successful simulator build plus physical-device test evidence for capabilities that the simulator cannot validate.

**Final release gate — signed iPhone installation**
- Once the owner has an active Apple Developer Program membership and registers the test iPhone UDID, configure signing securely in CI and create an Ad Hoc provisioning profile.
- Build, sign, verify, and export the installable IPA and OTA installation manifest. Verify installation from the Vivid website in Safari on the registered iPhone.
- Confirm app identity, icon, launch, authentication, playback, upgrade/reinstall behavior, and crash-free operation on the actual device.
- Do not describe a simulator build as an iPhone-installable release.

### Definition of done for every phase

A phase may be marked complete only when:
1. Its full agreed scope is implemented—no TODOs or placeholder behavior in user-facing paths.
2. The project builds successfully using the documented cloud CI workflow.
3. Automated checks and relevant regression tests pass.
4. The UI has been checked across the supported iPhone size/safe-area matrix.
5. Accessibility, loading, empty, error, and offline states are addressed for touched screens.
6. Performance has been measured and has no known blocker-level regression.
7. Android and Windows project files, scripts, and release paths remain unaffected unless a change is explicitly required and separately approved.
8. Known limitations and real-device-only checks are recorded honestly.

A green simulator build alone is not a finished product. Do not merge a phase while its acceptance gate is failing.

## App identity and Firebase registration

- The repository's existing Capacitor app ID is `com.vividcinema.app`. Treat this as the canonical iOS bundle identifier as well as the existing Android application ID, unless a verified Apple/Firebase configuration conflict is discovered.
- Android and iOS are separate app registrations inside the same Firebase project. The existing Android registration does not automatically register the iOS app.
- In Firebase Console, add an **iOS app** to the existing Vivid Cinema Firebase project with bundle ID exactly `com.vividcinema.app`. The iOS app nickname can be `Vivid Cinema iOS`; the App Store ID can remain blank while there is no App Store listing.
- Download the iOS-specific `GoogleService-Info.plist` from that iOS registration. Do not rename or reuse Android's `google-services.json` as an iOS config.
- The owner has now supplied the downloaded iOS plist. Its `BUNDLE_ID` is confirmed as `com.vividcinema.app`, and its Firebase project is `vivid-cinema`.
- The iOS build workflow accepts the plist through the GitHub Actions repository secret `IOS_GOOGLE_SERVICE_INFO_PLIST_BASE64`. The value must be the Base64 encoding of the complete iOS `GoogleService-Info.plist`; the workflow decodes it into the generated native project, validates the bundle ID, and then runs `npx cap sync ios`. The plist itself is not committed to Git.
- To create the secret, Base64-encode the downloaded plist locally and add the resulting single-line value under the repository's **Settings → Secrets and variables → Actions → New repository secret**. Do not paste the plist contents or encoded value into a public issue, PR, or chat. Until this secret is configured, CI emits a warning and builds without installing the Firebase native plist.
- Keep Firebase project identity, Auth providers, Firestore, Storage, and rules shared where intended, but verify each iOS auth provider's platform setup, redirect URL scheme, authorized domains, and any required provider-specific configuration.
- Never commit private signing certificates, provisioning profiles, API secrets, or service-account credentials. Firebase client configuration is not a substitute for server-side authorization; continue enforcing security in Firebase Rules and backend APIs.
- Do not add a placeholder or fabricated `GoogleService-Info.plist` to source control. The iOS build should fail clearly or omit Firebase-native initialization until the real iOS plist is supplied through an approved secure configuration path.
