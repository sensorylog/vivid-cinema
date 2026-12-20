const { ipcRenderer, contextBridge } = require("electron");


// Native IPC is exposed only to the bundled localhost UI, never to the hosted website.
if (location.hostname === "localhost") {
contextBridge.exposeInMainWorld("vividDownloads", Object.freeze({
  available: true,
  setOwner: ownerId => ipcRenderer.invoke("vivid-download-set-owner", ownerId),
  search: (query, media) => ipcRenderer.invoke("vivid-download-search", query, media),
  start: (result, media) => ipcRenderer.invoke("vivid-download-start", result, media),
  list: () => ipcRenderer.invoke("vivid-download-list"),
  mediaUrl: (id, fileIndex = 0) => ipcRenderer.invoke("vivid-download-media-url", id, fileIndex),
  openLocalFile: () => ipcRenderer.invoke("vivid-local-media-open"),
  nativePlayerAvailable: () => ipcRenderer.invoke("vivid-native-player-available"),
  openNativePlayerDownload: (id, fileIndex = 0, bounds) => ipcRenderer.invoke("vivid-native-player-open-download", id, fileIndex, bounds),
  openNativePlayerLocal: bounds => ipcRenderer.invoke("vivid-native-player-open-local", bounds),
  updateNativePlayerBounds: bounds => ipcRenderer.invoke("vivid-native-player-bounds", bounds),
  nativePlayerCommand: (action, value) => ipcRenderer.invoke("vivid-native-player-command", action, value),
  onNativePlayerState: callback => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("vivid-native-player-state", listener);
    return () => ipcRenderer.removeListener("vivid-native-player-state", listener);
  },
  releaseLocalFile: token => ipcRenderer.invoke("vivid-local-media-release", token),
  getPlaybackPosition: (id, fileIndex = 0) => ipcRenderer.invoke("vivid-playback-position-get", id, fileIndex),
  setPlaybackPosition: (id, fileIndex = 0, seconds = 0) => ipcRenderer.invoke("vivid-playback-position-set", id, fileIndex, seconds),
  clearPlaybackPosition: (id, fileIndex = 0) => ipcRenderer.invoke("vivid-playback-position-clear", id, fileIndex),
  chooseFolder: () => ipcRenderer.invoke("vivid-download-folder"),
  control: (id, action) => ipcRenderer.invoke("vivid-download-control", id, action),
  onProgress: callback => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("vivid-download-progress", listener);
    return () => ipcRenderer.removeListener("vivid-download-progress", listener);
  },
  onComplete: callback => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("vivid-download-complete", listener);
    return () => ipcRenderer.removeListener("vivid-download-complete", listener);
  },
  onError: callback => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("vivid-download-error", listener);
    return () => ipcRenderer.removeListener("vivid-download-error", listener);
  }
}));
}

// Give the Windows desktop document a reliable vertical scroll surface.
// The shared mobile layout contains touch-action: pan-x on horizontal poster rails;
// on Windows touchscreens this can swallow vertical gestures when they start on a rail.
if (location.hostname === "localhost") {
  const applyDesktopScrollPolicy = () => {
    if (!document.documentElement) return;
    document.documentElement.classList.add("vivid-desktop-app");
    if (!document.head || document.querySelector("[data-vivid-desktop-scroll-policy]")) return;
    const style = document.createElement("style");
    style.dataset.vividDesktopScrollPolicy = "true";
    style.textContent = `
      html.vivid-desktop-app:not(.vivid-search-open):not(.vivid-search-active):not(:has(body.vivid-modal-open)):not(:has(body.vivid-onboarding-active)) {
        height: 100% !important;
        min-height: 100% !important;
        max-height: none !important;
        overflow-x: hidden !important;
        overflow-y: auto !important;
        overscroll-behavior-y: auto !important;
        scrollbar-gutter: stable;
      }
      html.vivid-desktop-app:not(.vivid-search-open):not(.vivid-search-active):not(:has(body.vivid-modal-open)):not(:has(body.vivid-onboarding-active)) body {
        position: static !important;
        height: auto !important;
        min-height: 100vh !important;
        max-height: none !important;
        overflow-x: hidden !important;
        overflow-y: visible !important;
        overscroll-behavior-y: auto !important;
      }
      html.vivid-desktop-app .vivid-rail,
      html.vivid-desktop-app .vivid-feature-track {
        touch-action: pan-x pan-y !important;
        scroll-behavior: auto !important;
        scroll-snap-type: x proximity !important;
      }
      html.vivid-desktop-app:has(body.vivid-modal-open),
      html.vivid-desktop-app:has(body.vivid-onboarding-active),
      html.vivid-desktop-app.vivid-search-open,
      html.vivid-desktop-app.vivid-search-active {
        overflow-y: hidden !important;
      }
    `;
    document.head.appendChild(style);
  };
  applyDesktopScrollPolicy();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", applyDesktopScrollPolicy, { once: true });
  }
}

// Older dual-core/low-memory PCs get a lighter visual layer without changing
// application features. Modern machines retain the full cinematic styling.
(() => {
  const cores = Number(navigator.hardwareConcurrency || 0);
  const memory = Number(navigator.deviceMemory || 0);
  const legacy = (cores > 0 && cores <= 2) || (memory > 0 && memory <= 4);
  if (!legacy) return;

  const apply = () => {
    if (!document.documentElement) return;
    document.documentElement.classList.add("vivid-performance-legacy");
    if (!document.head || document.querySelector("[data-vivid-performance-styles]")) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = new URL("/styles/vivid-performance.css", location.origin).href;
    link.dataset.vividPerformanceStyles = "true";
    document.head.appendChild(link);
  };

  apply();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", apply, { once: true });
  }
})();

const trustedHosts = new Set(["localhost"]);
if (trustedHosts.has(location.hostname)) {
  window.addEventListener("offline", async () => {
    try {
      const offlineUrl = await ipcRenderer.invoke("vivid-offline-url");
      if (offlineUrl && !location.pathname.endsWith("/my-downloads.html")) location.replace(offlineUrl);
    } catch (error) {
      console.warn("Vivid could not open the offline library:", error?.message || error);
    }
  });
  let latestStatus = null;
  let banner = null;
  let message = null;
  let action = null;
  let dismissedVersion = null;

  const createBanner = () => {
    if (banner || !document.body) return;
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = new URL("/styles/vivid-desktop-update.css", location.origin).href;
    stylesheet.dataset.vividDesktopUpdateStyles = "true";
    document.head.appendChild(stylesheet);

    banner = document.createElement("aside");
    banner.className = "vivid-desktop-update";
    banner.setAttribute("role", "status");
    banner.setAttribute("aria-live", "polite");
    const brand = document.createElement("span");
    brand.className = "vivid-desktop-update__brand";
    brand.textContent = "✦";
    const copy = document.createElement("div");
    copy.className = "vivid-desktop-update__copy";
    const title = document.createElement("strong");
    title.className = "vivid-desktop-update__title";
    title.textContent = "Vivid Cinema update";
    message = document.createElement("span");
    message.className = "vivid-desktop-update__message";
    copy.append(title, message);
    action = document.createElement("button");
    action.type = "button";
    action.className = "vivid-desktop-update__action";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "vivid-desktop-update__close";
    close.textContent = "×";
    close.setAttribute("aria-label", "Dismiss update notification");
    close.addEventListener("click", () => {
      if (latestStatus?.version) dismissedVersion = latestStatus.version;
      banner.hidden = true;
    });
    banner.append(brand, copy, action, close);
    document.body.appendChild(banner);
  };

  const render = status => {
    latestStatus = status;
    if (!document.body || !status) return;
    if (status.state === "available" && status.version === dismissedVersion) return;
    if (status.state === "error" && !banner) return;
    createBanner();
    if (!banner) return;
    banner.hidden = false;
    action.disabled = false;
    if (status.state === "available") {
      message.textContent = "Version " + status.version + " is ready. Download it when you're ready.";
      action.textContent = "Update";
      action.onclick = async () => {
        action.disabled = true;
        action.textContent = "Starting…";
        try { await ipcRenderer.invoke("vivid-update-download"); }
        catch { render({ state: "error" }); }
      };
    } else if (status.state === "downloading") {
      message.textContent = "Downloading your update… " + status.percent + "%";
      action.textContent = status.percent + "%";
      action.disabled = true;
      action.onclick = null;
    } else if (status.state === "downloaded") {
      message.textContent = "Version " + status.version + " is downloaded and ready to install.";
      action.textContent = "Restart & install";
      action.onclick = async () => {
        action.disabled = true;
        action.textContent = "Restarting…";
        try { await ipcRenderer.invoke("vivid-update-install"); }
        catch { render({ state: "error" }); }
      };
    } else if (status.state === "error") {
      message.textContent = "The update couldn't be completed. You can keep watching and try again later.";
      action.textContent = "Dismiss";
      action.onclick = () => { banner.hidden = true; };
    }
  };

  ipcRenderer.on("vivid-update-status", (_event, status) => render(status));
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => render(latestStatus), { once: true });
  } else {
    render(latestStatus);
  }
}
