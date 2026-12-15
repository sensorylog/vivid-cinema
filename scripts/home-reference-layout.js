// Reference-matched home composition: use live Vivid catalogue data in the same places as the reference.
(() => {
  const byId = id => document.getElementById(id);
  const makeSection = (title, id) => {
    const section = document.createElement("section");
    section.className = "vivid-reference-side-section";
    section.dataset.referenceSection = id;
    const heading = document.createElement("div");
    heading.className = "vivid-reference-side-heading";
    const h = document.createElement("h2");
    h.textContent = title;
    heading.append(h);
    section.append(heading);
    return section;
  };
  const apply = () => {
    if (document.body?.dataset.vividPage !== "home" || document.body.dataset.vividReferenceHome === "true") return;
    const main = byId("home");
    const aside = document.querySelector(".vivid-home-context-rail");
    if (!main || !aside) return;
    document.body.dataset.vividReferenceHome = "true";

    // The home page is not a detail page: remove stray back controls and all app-download CTAs.
    main.querySelectorAll('.vivid-back-button,[data-back],.back-button,a[aria-label="Back"],button[aria-label="Back"]').forEach(node => node.remove());
    document.querySelectorAll('[data-app-download-link],a[href="downloads.html"]').forEach(node => node.remove());
    main.querySelectorAll(".vivid-download-promo,.vivid-feature-strip,.vivid-breathe,.vivid-home-breathe,.vivid-support-feature").forEach(node => node.remove());

    // Keep the top navigation minimal and aligned to the reference.
    const quick = main.querySelector(".vivid-home-quick-tabs");
    quick?.querySelectorAll('a[href*="search.html"]').forEach(node => node.remove());
    if (quick) quick.setAttribute("aria-label", "Browse movies, TV shows and anime");

    // Replace generic shortcut tiles with real continue-watching and top-rated catalogue modules.
    const accountHead = aside.querySelector(".vivid-home-context-head");
    aside.replaceChildren();
    if (accountHead) aside.append(accountHead);
    const continueSection = byId("continue-section");
    if (continueSection) {
      continueSection.hidden = false;
      continueSection.classList.add("vivid-reference-side-catalogue");
      aside.append(continueSection);
    }
    const topRated = byId("top-rated");
    if (topRated) {
      topRated.classList.add("vivid-reference-side-catalogue");
      aside.append(topRated);
    }
    const genres = makeSection("Genres", "genres");
    const chips = document.querySelector(".vivid-catalogue-chips");
    if (chips) {
      genres.append(chips);
      const explore = chips.closest(".vivid-catalogue-explore");
      if (explore) explore.remove();
    }
    aside.append(genres);

    // Bring the live catalogue directly under the feature artwork; no promotional alphabet/chip block.
    const shelves = main.querySelector(".vivid-section-wrap");
    if (shelves) {
      const firstShelf = shelves.querySelector("#continue-section");
      if (firstShelf) firstShelf.remove();
      const ratedShelf = shelves.querySelector("#top-rated");
      if (ratedShelf) ratedShelf.remove();
      const movies = shelves.querySelector("#movies");
      const tv = shelves.querySelector("#tv");
      const first = shelves.querySelector(".vivid-rails");
      if (movies) shelves.insertBefore(movies, first);
      const afterMovies = movies?.nextElementSibling || first;
      if (tv) shelves.insertBefore(tv, afterMovies);
    }
    const footer = document.querySelector(".vivid-footer");
    footer?.querySelectorAll('a[href="downloads.html"]').forEach(node => node.remove());
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", apply, { once: true });
  else apply();
})();
