# Vivid Cinema — For You Flagship Experience Rebuild

## Goal

Rebuild the For You page into a flagship, premium entertainment-discovery experience with a distinct Vivid identity. The work is intentionally split into two phases in this single pull request:

1. **Phase 1 — Interface and experience:** make the page feel substantially more capable, polished, cinematic, and intuitive while preserving existing features and behaviour.
2. **Phase 2 — Discovery intelligence:** upgrade the engines behind the new experience so the real behaviour, matching quality, explanations, and resilience fulfil what the interface promises.

The interface must not make claims that the current engine cannot fulfil until the corresponding Phase 2 capability is implemented and verified.

## Product principles

- Premium, cinematic, editorial art direction; not a clone of Netflix or Apple TV.
- Vivid has its own visual identity, motion language, typography, and interaction patterns.
- The page should feel rich and capable without becoming cluttered or heavy.
- Strong hierarchy: users immediately understand the three ways to discover:
  1. Remember something — Vivid Recall.
  2. Know the mood or clues — quick discovery search.
  3. Want inspiration — personalised picks and collections.
- Preserve accessibility, responsive behaviour, keyboard operation, reduced-motion preferences, and readable contrast.
- Performance is part of premium quality: avoid oversized assets, layout shifts, unnecessary scripts, and expensive effects.
- Preserve existing account boundaries, privacy expectations, catalogue routing, feedback, watch progress, and recommendation data.

## Existing capabilities to preserve

- Vivid Recall conversational memory-based title identification.
- Recall content type selector (movie, TV series, or both), starter prompts, new-chat action, status, AI path, TMDB title checks, and local fallback.
- Quick search by plot, mood, character, scene, and filters.
- Content type filters: For You, Movies, Series, Anime.
- Personalised picks, plot matches, intent-based recommendations, and trending fallback.
- More like this / Not for me feedback and Undo.
- Continue Watching, conditionally displayed when progress exists.
- Because You Liked, conditionally displayed when explicit likes exist.
- Live TV shortcut.
- Existing site navigation, authentication, media routes, and account-switch behaviour.

## Phase 1 — Interface and experience rebuild

### 1. Experience architecture
- Establish a clear discovery landing experience with three distinct entry points: Recall, Explore by mood/clue, and Discover for me.
- Give Vivid Recall signature-feature prominence without forcing all discovery controls into one crowded hero.
- Separate search and filters from the Recall conversation so their purposes are immediately clear.
- Create a deliberate page rhythm: opening statement, signature Recall module, quick discovery, recommendation feed, Continue Watching, and Because You Liked.
- Keep conditional sections hidden when there is no relevant data; avoid empty visual shells.

### 2. Visual system
- Define consistent design tokens for surfaces, borders, text hierarchy, accent colour, spacing, radii, shadows, focus states, and motion.
- Use a distinctive cinematic dark visual language with restrained luminous accents and editorial composition.
- Upgrade typography, hierarchy, density, and whitespace.
- Create consistent components for section headers, chips, inputs, buttons, cards, status messages, and collection rails.
- Avoid layering endless CSS overrides; consolidate page styles into a maintainable system.

### 3. Vivid Recall presentation
- Redesign the chat panel as a premium guided investigation space.
- Improve the empty/first-use state, message hierarchy, composer, selected content type, starter clue prompts, sending/loading state, candidate result presentation, and new conversation action.
- Preserve current chat wiring in Phase 1; do not imply unimplemented engine features.
- Candidate cards must remain honest about current verification and source status.

### 4. Explore and recommendations
- Design a distinct mood/description search surface with examples and clear filter feedback.
- Improve filter chips, active state, reset/clear behaviour, and query summary.
- Build polished recommendation cards with readable metadata, rationale, poster treatment, and clear feedback actions.
- Present collections with responsive horizontal rails or grids as appropriate, without breaking existing data rendering.
- Improve Continue Watching progress presentation and Because You Liked collection hierarchy.
- Keep Live TV discoverable without allowing it to compete with the primary discovery tasks.

### 5. Responsive, accessible, and performant delivery
- Design mobile-first interaction details as well as desktop/tablet layouts.
- Ensure touch targets, keyboard navigation, visible focus, semantic landmarks, ARIA status announcements, and reduced-motion support.
- Prevent horizontal overflow and card clipping at narrow widths.
- Use efficient CSS and existing poster/image delivery patterns; lazy-load below-the-fold imagery.
- Avoid new heavyweight dependencies unless a demonstrated requirement justifies one.
- Include robust skeleton/loading, empty, error, retry, and no-results states.

### Phase 1 acceptance criteria
- All existing features listed above remain available and function.
- No dead buttons, fake controls, or decorative elements presented as working features.
- Recall, quick search, and recommendations are visually and functionally distinct.
- Page is responsive at phone, tablet, and desktop sizes.
- No regressions to auth, account switching, media routes, feedback, library, or progress events.
- Reduced-motion and keyboard/focus behaviour are respected.
- Page styles are coherent and maintainable, not a stack of experimental overrides.
- Run available lint/tests/build checks and document any checks that cannot be run in the environment.

## Phase 2 — Engine and experience intelligence upgrade

Phase 2 aligns the underlying behaviour with the upgraded interface. Keep the scope tied to For You / Recall and its direct dependencies.

### 1. Recall investigation pipeline
- Extract structured clues from user messages: plot events, scenes, characters, setting, objects, genre, time period, language, approximate release era, and content type when stated.
- Maintain conversation context and update clue state as users correct or add details.
- Ask a focused follow-up only when it meaningfully narrows the candidate space; do not repeatedly ask generic questions.
- Search using multiple complementary paths where available: catalogue metadata, plot/keyword matching, people/character clues, and structured filters.
- Rank candidates using transparent evidence signals rather than relying on one exact-title text match.
- Preserve strict catalogue validation so unsupported titles are not presented as confirmed Vivid matches.
- Handle alternate titles, original titles, regional titles, and TV/movie ambiguity without silently accepting weak matches.
- Show why a candidate is suggested, distinguishing confirmed catalogue metadata from inferred clue similarity.
- Support candidate feedback such as correct match, close but not right, and show more, only where the underlying actions genuinely work.
- Keep local fallback useful and clearly communicate when AI is unavailable.

### 2. Mood and natural-language discovery
- Improve intent parsing for genres, tone, runtime, year/era, language, region, animation/anime, media type, and plot descriptions.
- Distinguish hard constraints from soft preferences.
- Reflect interpreted constraints accurately in the interface and allow users to remove or adjust them.
- Avoid silently dropping constraints; communicate limitations when the catalogue cannot satisfy them.
- Improve ranking and fallback behaviour for sparse or ambiguous searches.

### 3. Personalisation and recommendation quality
- Audit signals used by personal recommendations: explicit likes, dismissals, watch progress, completed titles, clicks, and recency where appropriate.
- Ensure explicit feedback has understandable and consistent effects.
- Avoid over-personalisation from a single click or accidental interaction.
- Improve recommendation diversity and reduce repeated or near-duplicate suggestions.
- Provide concise, evidence-based recommendation reasons; do not fabricate explanations.
- Keep recommendations isolated by active account and clear stale results on account changes.
- Retain trending fallback as a fallback, not as a misleading personalised result.

### 4. Reliability and observability
- Add focused tests for clue extraction, candidate ranking, alternate-title handling, media-type filtering, intent parsing, feedback, and account isolation.
- Handle network, AI quota, catalogue, malformed response, and empty-result failures gracefully.
- Avoid unbounded chat history or excessive upstream requests; use explicit limits and sensible caching.
- Ensure cancellation/stale-request protection remains correct when users submit new queries quickly.
- Keep logs useful for debugging without exposing private conversation content unnecessarily.

### Phase 2 acceptance criteria
- Every visible Recall/search/recommendation action maps to a real, tested behaviour.
- Candidate results are catalogue-validated and accompanied by defensible match explanations.
- Alternate titles and clue combinations are handled more reliably than current exact-title-only verification.
- Filters shown to users reflect the actual query constraints.
- Feedback and personalisation behave consistently across sessions/accounts.
- AI and network failure paths retain a usable fallback.
- Automated tests cover critical matching and ranking behaviour; available project checks pass.

## Scope boundaries

- Do not redesign unrelated Vivid pages in this PR.
- Do not change streaming players, downloads, Windows/Android apps, Live TV internals, or the Newsroom.
- Do not replace the entire recommendation architecture without evidence that a focused improvement cannot meet the requirements.
- Do not remove existing features to simplify the page.
- Do not add speculative capabilities to the UI unless they are implemented and tested in Phase 2.
- No claim of physical-device or production visual validation unless those tests are actually performed.

## Delivery sequence within this PR

1. Audit current For You markup, styles, chat flow, recommendation dependencies, and relevant tests.
2. Implement Phase 1 visual system and page structure.
3. Wire and verify all preserved interactions; run responsive/accessibility checks.
4. Implement Phase 2 Recall and discovery pipeline improvements.
5. Add/adjust automated tests and run project checks.
6. Review the complete diff for scope drift, performance regressions, accessibility gaps, and misleading UI claims.
7. Update this document with actual implementation notes and test outcomes before marking the PR ready.

## Initial repository observations

- Main page: `for-you.html`.
- Page controller: `scripts/for-you.js`.
- Recall chat: `scripts/vivid-recall-chat.js`.
- Recommendation and intent dependencies include `scripts/recommendations.js`, `scripts/intent-parser.js`, and `scripts/plot-search.js`.
- Existing page already has Recall, quick search, content filters, recommendation feedback, Continue Watching, Because You Liked, and Live TV.
- Existing CSS contains repeated/experimental override layers; Phase 1 should consolidate rather than append another override layer.
- Current Recall verification uses normalized title matching against TMDB; this is stricter than unverified free-form output but can miss alternate titles and is not full semantic clue verification.


## Implementation notes — current branch

### Phase 1 — Interface
- Rebuilt the page hierarchy around Recall, Explore, and personalised discovery, with a dedicated Recall workspace, separate quick-discovery controls, clear content filters, recommendation cards, and conditional secondary rails.
- Added a page-local responsive visual system with accessible focus states, touch-friendly layouts, reduced-motion handling, and explicit loading, empty, retry, and error states.
- Preserved existing navigation, media routes, authentication, progress, account-switch handling, feedback, and Live TV entry point.
- The interface remains intentionally honest about catalogue-checked possible matches; a catalogue search result is not presented as proof that a title is definitely the remembered film.

### Phase 2 — Engine
- Added `scripts/discovery-engine.js` for deterministic structured Recall clues (story devices, settings, distinctive objects, character roles, relationships, story events, release era, language, and media type).
- Added multi-signal candidate evidence scoring, evidence labels for Recall results, duplicate-identity protection, and a diversity adjustment that reduces repetitive genre/title selections.
- Integrated the evidence-aware ranking into plot search while retaining the existing TMDB keyword/discover retrieval paths, strict canonical/alternate-title validation, and local fallback.
- Added soft mood ranking for recognised moods (for example feel-good, mind-bending, dark, romantic, scary, funny, adventurous, emotional, and cozy). These are ranking signals, not falsely represented as hard catalogue filters.
- Kept the existing account-scoped taste, feedback, progress, and recommendation-memory signals in the recommendation pipeline.

### Verification
- Added automated tests for structured Recall clue extraction, evidence scoring, duplicate protection/diversity, and soft mood relevance.
- GitHub Actions is the source of truth for the full repository test/syntax checks on the final branch head. Record the final run result here before merge.
- Browser/device visual inspection is not claimed unless a browser run is completed and inspected; automated navigation smoke tests do not substitute for a visual review.
