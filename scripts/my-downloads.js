// The website offline library is not yet connected to the native Android and Windows download libraries.
if (window.vividDownloads?.available) {
  void import("./downloads/desktop-offline.js?windows-mpv-embedded-v2").catch(error => {
    console.error("Vivid offline library could not start:", error);
    const message = document.getElementById("offline-message");
    if (message) message.textContent = "Your offline library could not be opened. " + (error?.message || "Please restart Vivid Cinema.");
  });
} else {
  const notice = document.getElementById("offline-notice-copy");
  const message = document.getElementById("offline-message");
  const unavailable = "Your offline downloads are available inside the Vivid Cinema Android or Windows app. Open the app on your device to manage and play saved titles.";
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
  document.body.classList.add("vivid-downloads-apps-only");
}
