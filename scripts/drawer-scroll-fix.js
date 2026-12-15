/**
 * Vivid Cinema — desktop drawer scroll fix
 * Stops trackpad/mouse wheel from scrolling the page when the pointer is over the open sidebar.
 * Safe to load after app-shell.js; re-binds wheel handlers on the drawer header.
 */
(function vividDrawerScrollFix() {
  const bind = () => {
    const header = document.querySelector(
      "header.vivid-sidebar-header, header.vivid-topbar, header.vivid-unified-header"
    );
    if (!header || header.dataset.vividDrawerScrollFix === "1") return;
    header.dataset.vividDrawerScrollFix = "1";

    header.addEventListener(
      "wheel",
      (event) => {
        if (!document.body.classList.contains("vivid-sidebar-open") || !event.deltaY) return;
        event.preventDefault();
        event.stopPropagation();
        const maxScroll = Math.max(0, header.scrollHeight - header.clientHeight);
        if (maxScroll <= 0) return;
        header.scrollTop = Math.max(0, Math.min(maxScroll, header.scrollTop + event.deltaY));
      },
      { passive: false }
    );

    document.addEventListener(
      "wheel",
      (event) => {
        if (!document.body.classList.contains("vivid-sidebar-open") || !event.deltaY) return;
        if (!header.contains(event.target)) return;
        event.preventDefault();
      },
      { passive: false, capture: true }
    );
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bind, { once: true });
  } else {
    bind();
  }
  window.addEventListener("vivid:profile-gate-ready", () => {
    const header = document.querySelector(
      "header.vivid-sidebar-header, header.vivid-topbar, header.vivid-unified-header"
    );
    if (header) delete header.dataset.vividDrawerScrollFix;
    bind();
  });
  setTimeout(bind, 0);
  setTimeout(bind, 500);
  setTimeout(bind, 1500);
})();
