# Vivid Cinema Website Unification — Phase 2 Design

**Date:** 2026-12-15

## Intent
Make every Vivid Cinema website page feel like one coherent premium product rather than a collection of page-specific UI stacks. Remove the permanent left navigation rail on tablet and desktop while keeping every destination easy to reach.

## Goals
- Establish one shared visual language for page surfaces, typography, spacing, controls, cards, borders, and focus states.
- Apply shared design rules across all pages that load the Vivid app shell, while retaining page-specific composition where it is meaningful.
- Replace the permanent tablet/desktop rail with an on-demand overlay drawer opened from a persistent compact menu control.
- Preserve route destinations, active-page indication, search, notifications, language controls, mobile bottom navigation, profile gating, Kids Mode, PWA/offline behavior, streaming, authentication, and existing business logic.
- Respect reduced motion, safe areas, keyboard navigation, focus visibility, and small viewport constraints.

## Non-goals
- No Android or Windows application source changes.
- No backend, API, streaming-provider, anime, authentication, or download-engine changes.
- No wholesale removal of legacy CSS based only on file size or selector counts.
- No claims of measured performance gains without fresh browser traces.

## Approaches considered
1. Keep the fixed rail and restyle it. Lowest implementation risk, but contradicts the requirement that navigation not permanently occupy the screen.
2. Use a compact persistent rail. Saves space but still permanently reserves a column and keeps the existing navigation metaphor.
3. Use an on-demand overlay drawer with a compact persistent trigger. Chosen: content receives the full viewport, navigation is available when requested, and the mobile bottom bar remains intact. It preserves the existing grouped destinations and active route model.

## Design decisions
- Tablet and desktop use the same left-side overlay drawer, hidden by default and shown only while open. A compact menu trigger remains fixed at the upper-left edge of the content shell.
- Opening the drawer shows a dimmed backdrop; clicking outside or selecting a destination closes it. Escape closes it and focus returns to the trigger. The drawer is keyboard reachable and uses aria-expanded, aria-controls, and an accessible label.
- Phones retain the current five-slot bottom navigation and More menu; they do not get the desktop drawer trigger.
- Shared app-shell CSS is the canonical place for cross-page foundations. Page-specific layouts and features remain owned by their existing stylesheets.
- Visual consolidation is additive and evidence-led: common primitives are normalized first, then page-specific conflicts are migrated in subsequent redesign passes.

## Constraints
- Keep the current vanilla HTML/CSS/JavaScript architecture.
- Continue work on the existing draft PR #652 and branch feat/website-ui-overhaul.
- Website-only changes in this PR.

## Cross-page redesign scope

The shared system must cover every published, user-facing HTML route, not only pages that already load the app shell. The repository has 53 HTML files, including a Google Search Console verification document; the shared design layer applies to all actual Vivid pages and excludes only the machine-verification document from visual acceptance checks.

The redesign uses shared primitives while preserving page-family composition:
- Discovery and catalogue: Home, Discover, For You, Search, Movies/Series collections, title details, person details, Anime, and Live.
- Playback: Watch, Anime Watch, African Stories Watch, and Watch Rooms transition pages. Player geometry and provider behavior remain unchanged.
- Personal spaces: Library, Account, Profiles, Achievements, Parent Controls, My Downloads, and Offline.
- Editorial and public information: News, News Story, About, Contact, Help, Terms, Privacy, Cookies, Accessibility, Community, and support/donation pages.
- App distribution: Downloads and the public landing page.

Shared rules cover page atmosphere, type scale, page gutters, reading widths, section headings, cards, raised panels, form controls, focus states, empty/loading states, and responsive spacing. Family-specific rules may preserve a distinct hero, rail, player, form, or reading layout; the goal is one recognizable Vivid product, not identical page templates.

## Download availability behavior

- Windows installer and portable downloads remain available from the website.
- The Android app remains listed, but the website must not expose a direct APK action or APK release URL. The Android card clearly explains that website APK downloads are unavailable.
- Movie/episode download actions on the website must explain that downloads are currently available only in the Vivid Cinema Windows app.
- Native Android and Windows app download functionality is outside this website-only policy change and must remain intact.
