const OWNER = "sensorylog";
const REPO = "vivid-cinema";
const RELEASE_API = `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`;
const RELEASE_PAGE = `https://github.com/${OWNER}/${REPO}/releases/latest`;
const RELEASES_API = `https://api.github.com/repos/${OWNER}/${REPO}/releases?per_page=100`;
const ANDROID_STABLE_TAG = "android-v3.0.4";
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
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${size.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function setAssetSize(id, asset, prefix) {
  const small = byId(id)?.querySelector("small");
  if (!small || !asset) return;
  const size = humanSize(asset.size);
  if (size) small.textContent = `${prefix} · ${size}`;
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { Accept: "application/vnd.github+json" },
    cache: "no-store"
  });
  if (!response.ok) throw new Error(`Release lookup returned ${response.status}`);
  return response.json();
}

function setReleaseFallback() {
  setDownload("windows-installer", RELEASE_PAGE, "View the latest official Vivid Cinema Windows installer");
  setDownload("windows-portable", RELEASE_PAGE, "View the latest official Vivid Cinema portable build");
}

function compareAndroidTags(left, right) {
  const parse = value => /^android-v(\d+)\.(\d+)\.(\d+)$/i.exec(value || "");
  const a = parse(left.tag_name);
  const b = parse(right.tag_name);
  if (!a) return 1;
  if (!b) return -1;
  for (let i = 1; i <= 3; i += 1) {
    const delta = Number(b[i]) - Number(a[i]);
    if (delta) return delta;
  }
  return String(right.published_at || "").localeCompare(String(left.published_at || ""));
}

async function loadLatestAndroidRelease() {
  const releases = await fetchJson(RELEASES_API);
  const release = (Array.isArray(releases) ? releases : [])
    .filter(item => !item.draft && !item.prerelease && /^android-v\d+\.\d+\.\d+$/i.test(item.tag_name || ""))
    .sort(compareAndroidTags)[0];
  const apk = release?.assets?.find(asset => asset.name === "vivid-cinema.apk");
  if (!apk?.browser_download_url) throw new Error("No published Android APK release asset was found");
  setDownload("android-apk", apk.browser_download_url, apk.name || "vivid-cinema.apk");
  const small = byId("android-apk")?.querySelector("small");
  const version = String(release.tag_name).replace(/^android-v/i, "");
  if (small) small.textContent = "Android " + version + " · " + (humanSize(apk.size) || "APK");
  const versionLabel = byId("android-release-version");
  if (versionLabel) versionLabel.textContent = "Android " + version;
  return release;
}
function compareWindowsTags(left, right) {
  const parse = value => /^v(\d+)\.(\d+)\.(\d+)$/i.exec(value || "");
  const a = parse(left.tag_name);
  const b = parse(right.tag_name);
  if (!a) return 1;
  if (!b) return -1;
  for (let i = 1; i <= 3; i += 1) {
    const delta = Number(b[i]) - Number(a[i]);
    if (delta) return delta;
  }
  return String(right.published_at || "").localeCompare(String(left.published_at || ""));
}

async function loadLatestReleases() {
  setReleaseFallback();
  const missing = [];
  try {
    const releases = await fetchJson(RELEASES_API);
    const windowsRelease = (Array.isArray(releases) ? releases : [])
      .filter(item => !item.draft && !item.prerelease && /^v\d+\.\d+\.\d+$/i.test(item.tag_name || ""))
      .filter(item => (item.assets || []).some(asset => /^Vivid-Cinema-Setup-\d+(?:\.\d+){1,3}\.exe$/i.test(asset.name || "")))
      .sort(compareWindowsTags)[0];
    const assets = windowsRelease?.assets || [];
    const installer = assets.find(asset => /^Vivid-Cinema-Setup-\d+(?:\.\d+){1,3}\.exe$/i.test(asset.name || ""));
    const portable = assets.find(asset => /^Vivid-Cinema-Portable-\d+(?:\.\d+){1,3}\.exe$/i.test(asset.name || ""));

    if (installer?.browser_download_url) {
      setDownload("windows-installer", installer.browser_download_url, installer.name);
      setAssetSize("windows-installer", installer, "Windows " + windowsRelease.tag_name.replace(/^v/i, ""));
    } else missing.push("Windows installer");

    if (portable?.browser_download_url) {
      setDownload("windows-portable", portable.browser_download_url, portable.name);
      setAssetSize("windows-portable", portable, "Windows portable " + windowsRelease.tag_name.replace(/^v/i, ""));
    } else missing.push("portable Windows build");

    if (windowsRelease) {
      const version = windowsRelease.tag_name.replace(/^v/i, "");
      byId("release-version").textContent = "Windows " + version;
      if (windowsRelease.published_at) {
        const date = new Date(windowsRelease.published_at);
        if (!Number.isNaN(date.getTime())) {
          byId("release-date").textContent = "Released " + new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
        }
      }
    } else missing.push("Windows release information");
  } catch (error) {
    missing.push("Windows release information");
  }

  try {
    await loadLatestAndroidRelease();
  } catch (error) {
    missing.push("Android APK release");
    const androidLink = byId("android-apk");
    if (androidLink) androidLink.href = RELEASE_PAGE + "?q=android";
  }

  byId("downloads-status").textContent = missing.length
    ? "Some downloads are unavailable: " + missing.join(", ") + ". Open the relevant release page for details."
    : "Windows and Android downloads are listed separately with their own latest versions.";
}
const releaseReady = loadLatestReleases().catch(() => {
  byId("downloads-status").textContent = "Using official release pages. If a direct download is unavailable, open release notes to see the latest builds.";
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
    } finally {
      link.removeAttribute("aria-busy");
    }
  });
}
releaseReady.then(() => {
  for (const id of ["windows-installer", "windows-portable", "android-apk"]) {
    const link = byId(id);
    if (link) link.dataset.releaseReady = "true";
  }
});
