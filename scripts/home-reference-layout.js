// Reorder the existing live catalogue ahead of secondary promotion blocks.
(() => {
  const apply = () => {
    if (document.body?.dataset.vividPage !== "home") return;
    const main = document.getElementById("home");
    const shelves = main?.querySelector(".vivid-section-wrap");
    const promo = main?.querySelector(".vivid-download-promo");
    if (!main || !shelves || !promo || shelves.dataset.referenceOrder === "true") return;
    shelves.dataset.referenceOrder = "true";
    main.insertBefore(shelves, promo);
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", apply, { once: true });
  } else apply();
})();
