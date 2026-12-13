const OWNER = "sensorylog";
const REPO = "vivid-cinema";
const API_ROOT = "https://api.github.com/repos/" + OWNER + "/" + REPO;
const RELEASE_API = API_ROOT + "/releases/latest";
const RELEASE_PAGE = "https://github.com/" + OWNER + "/" + REPO + "/releases";
const byId = id => document.getElementById(id);

function setDownload(id, url, filename) {
  const link = byId(id);
  if (!link || !url) return;
  link.href = url;
  link.dataset.filename = filename || "";
  link.rel = "noopener";
}
function humanSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let size = bytes, unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return size.toFixed(unit === 0 ? 0 : 1) + " " + units[unit];
}
function setAssetSize(id, asset, prefix) {
  const small = byId(id)?.querySelector("small");
  if (!small || !asset) return;
  const size = humanSize(asset.size);
  if (size) small.textContent = prefix + " · " + size;
}
async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { Accept: "application/vnd.github+json" },
    cache: "no-store"
  });
  if (!response.ok) throw new Error("Release lookup returned " + response.status);
  return response.json();
}
function setReleaseFallback() {
  setDownload("windows-installer", RELEASE_PAGE + "/latest", "View the latest official Vivid Cinema Windows installer");
  setDownload("windows-portable", RELEASE_PAGE + "/latest", "View the latest official Vivid Cinema portable build");
}
async function loadLatestRelease() {
  setReleaseFallback();
  const release = await fetchJson(RELEASE_API);
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const installer = assets.find(asset => /^Vivid-Cinema-Setup-\\d+(?:\\.\\d+){1,3}\\.exe$/i.test(asset.name || ""));
  const portable = assets.find(asset => /^Vivid-Cinema-Portable-\\d+(?:\\.\\d+){1,3}\\.exe$/i.test(asset.name || ""));
  const missing = [];
  if (installer) { setDownload("windows-installer", installer.browser_download_url, installer.name); setAssetSize("windows-installer", installer, "Windows installer"); }
  else missing.push("Windows installer");
  if (portable) { setDownload("windows-portable", portable.browser_download_url, portable.name); setAssetSize("windows-portable", portable, "Portable Windows build"); }
  else missing.push("portable Windows build");
  const version = String(release.tag_name || release.name || "").replace(/^v/i, "");
  if (version) byId("release-version").textContent = "Windows version " + version;
  if (release.published_at) {
    const date = new Date(release.published_at);
    if (!Number.isNaN(date.getTime())) byId("release-date").textContent = "Windows release · " + new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
  }
  byId("all-releases").href = RELEASE_PAGE;
  byId("downloads-status").textContent = missing.length
    ? "Some Windows downloads need attention: " + missing.join(", ") + ". Open all official releases for details."
    : "Windows downloads are available. The Android APK remains unavailable until device validation is complete.";
}
const releaseReady = loadLatestRelease().catch(() => {
  byId("downloads-status").textContent = "Windows release details are temporarily unavailable. Open all official releases for the latest Windows build. The Android APK is not currently offered.";
});
for (const id of ["windows-installer", "windows-portable"]) {
  const link = byId(id);
  link?.addEventListener("click", async event => {
    if (link.dataset.releaseReady === "true") return;
    event.preventDefault();
    link.setAttribute("aria-busy", "true");
    try {
      await releaseReady;
      link.dataset.releaseReady = "true";
      window.location.assign(link.href);
    } finally { link.removeAttribute("aria-busy"); }
  });
}
releaseReady.then(() => {
  for (const id of ["windows-installer", "windows-portable"]) {
    const link = byId(id);
    if (link) link.dataset.releaseReady = "true";
  }
});
