const OWNER = "sensorylog";
const REPO = "vivid-cinema";
const API_ROOT = "https://api.github.com/repos/" + OWNER + "/" + REPO;
const RELEASE_API = API_ROOT + "/releases/latest";
const ANDROID_RELEASES_API = API_ROOT + "/releases?per_page=100";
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
  setDownload("android-apk", RELEASE_PAGE, "View official Vivid Cinema Android releases");
}
function androidVersion(tag) {
  const match = /^android-v(\d+)\.(\d+)\.(\d+)$/.exec(String(tag || ""));
  return match ? match.slice(1).map(Number) : null;
}
function compareAndroidVersions(a, b) {
  const left = androidVersion(a.tag_name) || [0,0,0];
  const right = androidVersion(b.tag_name) || [0,0,0];
  for (let i = 0; i < 3; i += 1) if (left[i] !== right[i]) return right[i] - left[i];
  return 0;
}
function selectLatestAndroidRelease(releases) {
  return (Array.isArray(releases) ? releases : [])
    .filter(release => !release.draft && !release.prerelease && androidVersion(release.tag_name))
    .sort(compareAndroidVersions)
    .find(release => Array.isArray(release.assets) && release.assets.some(asset => asset.name === "Vivid-Cinema-Android.apk")) || null;
}
async function loadLatestRelease() {
  setReleaseFallback();
  const [windowsResult, androidResult] = await Promise.all([
    Promise.allSettled([fetchJson(RELEASE_API)]).then(results => results[0]),
    Promise.allSettled([fetchJson(ANDROID_RELEASES_API)]).then(results => results[0])
  ]);
  const missing = [];
  if (windowsResult.status === "fulfilled") {
    const release = windowsResult.value;
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const installer = assets.find(asset => /^Vivid-Cinema-Setup-\d+(?:\.\d+){1,3}\.exe$/i.test(asset.name || ""));
    const portable = assets.find(asset => /^Vivid-Cinema-Portable-\d+(?:\.\d+){1,3}\.exe$/i.test(asset.name || ""));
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
  } else missing.push("Windows release information");

  if (androidResult.status === "fulfilled") {
    const release = selectLatestAndroidRelease(androidResult.value);
    const asset = release?.assets?.find(item => item.name === "Vivid-Cinema-Android.apk");
    if (release && asset?.browser_download_url) {
      setDownload("android-apk", asset.browser_download_url, asset.name);
      setAssetSize("android-apk", asset, "Android APK");
      const versionNode = byId("android-release-version");
      if (versionNode) versionNode.textContent = "Version " + androidVersion(release.tag_name).join(".") + " · " + humanSize(asset.size);
    } else missing.push("Android APK");
  } else missing.push("Android release information");

  byId("all-releases").href = RELEASE_PAGE;
  byId("downloads-status").textContent = missing.length
    ? "Some downloads need attention: " + missing.join(", ") + ". Open all official releases for details."
    : "Choose the Windows or Android app for your device.";
}
const releaseReady = loadLatestRelease().catch(() => {
  byId("downloads-status").textContent = "Using official release pages. If a direct download is unavailable, open all releases to see the latest builds.";
});
for (const id of ["windows-installer", "windows-portable", "android-apk"]) {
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
  for (const id of ["windows-installer", "windows-portable", "android-apk"]) {
    const link = byId(id);
    if (link) link.dataset.releaseReady = "true";
  }
});
