// Offline movie and episode downloads are intentionally restricted to the Vivid Cinema Windows app.
if (window.vividDownloads?.available) {
  void import("./downloads/desktop-offline.js?windows-mpv-embedded-v1").catch(error => {
    console.error("Vivid offline library could not start:", error);
    const message = document.getElementById("offline-message");
    if (message) message.textContent = "Your offline library could not be opened. " + (error?.message || "Please restart Vivid Cinema.");
  });
} else {
  const notice = document.getElementById("offline-notice-copy");
  const message = document.getElementById("offline-message");
  const unavailable = "Downloads are currently available only in the Vivid Cinema Windows app.";
  if (notice) notice.textContent = unavailable;
  if (message) message.textContent = unavailable;
  for (const selector of [
    "#desktop-download-search",
    ".offline-summary",
    "#offline-continue-section",
    "#offline-library-tools",
    ".offline-list-section",
    "#offline-player-section",
    "#offline-title-dialog",
    "#offline-open-local-file",
    "#offline-footnote"
  ]) {
    const element = document.querySelector(selector);
    if (element) element.hidden = true;
  }
  document.body.classList.add("vivid-downloads-windows-only");
}
