const OWNER = "sensorylog";
const REPO = "vivid-cinema";
const RELEASE_API = `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`;
const RELEASE_PAGE = `https://github.com/${OWNER}/${REPO}/releases/latest`;
const RELEASES_API = `https://api.github.com/repos/${OWNER}/${REPO}/releases?per_page=100`;\nconst ANDROID_TAG = /^android-v(\\d+)\\.(\\d+)\\.(\\d+)$/i;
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

function compareAndroidTags(left, right) {\n  const a = ANDROID_TAG.exec(String(left?.tag_name || ""));\n  const b = ANDROID_TAG.exec(String(right?.tag_name || ""));\n  if (!a) return 1;\n  if (!b) return -1;\n  for (let i = 1; i <= 3; i += 1) {\n    const delta = Number(b[i]) - Number(a[i]);\n    if (delta) return delta;\n  }\n  return String(right.published_at || "").localeCompare(String(left.published_at || ""));\n}\n\nfunction compareWindowsTags(left, right) {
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
    const androidRelease = releases\n      .filter(item => !item.draft && !item.prerelease && ANDROID_TAG.test(String(item.tag_name || "")))\n      .sort(compareAndroidTags)[0];\n    const androidApk = androidRelease?.assets?.find(asset => asset.name === "Vivid-Cinema-Android.apk");\n    if (androidApk?.browser_download_url) {\n      setDownload("android-apk", androidApk.browser_download_url, androidApk.name);\n      setAssetSize("android-apk", androidApk, "Android " + androidRelease.tag_name.replace(/^android-v/i, ""));\n      byId("android-release-version").textContent = "Android " + androidRelease.tag_name.replace(/^android-v/i, "");\n    } else {\n      setDownload("android-apk", `https://github.com/${OWNER}/${REPO}/releases`, "View official Android releases");\n      missing.push("Android APK");\n    }\n\n    const assets = windowsRelease?.assets || [];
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

  byId("downloads-status").textContent = missing.length
    ? "Some app downloads are unavailable: " + missing.join(", ") + ". Open the official releases page for details."
    : "Latest Windows and Android app downloads are ready.";
}
const releaseReady = loadLatestReleases().catch(() => {
  byId("downloads-status").textContent = "Using official release pages. If a direct download is unavailable, open the matching app release.";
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
