const bridge = window.VividNativeDownloads;
const root = document.querySelector(".offline-library");
const notice = document.getElementById("offline-notice-copy");
const heading = document.querySelector(".offline-heading");
const formatBytes = value => {
  const bytes = Number(value) || 0;
  if (bytes <= 0) return "Size calculating";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const power = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return (bytes / (1024 ** power)).toFixed(power ? 1 : 0) + " " + units[power];
};
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const stateName = value => typeof value === "string" ? value.toLowerCase() :
  ({0:"queued",1:"paused",2:"downloading",3:"completed",4:"failed",5:"removing",7:"queued"})[Number(value)] || "queued";
if (!bridge || !root) throw new Error("Vivid's native download service is unavailable.");
const section = document.createElement("section");
section.className = "vivid-native-downloads";
section.setAttribute("aria-label", "Vivid offline library");
section.innerHTML = [
  '<header class="vivid-native-downloads-head"><div><p class="vivid-native-downloads-kicker">VIVID CINEMA · OFFLINE</p><h2>My Downloads</h2><span>Your movies and episodes, ready whenever you are.</span></div><button type="button" data-refresh aria-label="Refresh downloads">↻</button></header>',
  '<div class="vivid-native-downloads-stats" aria-label="Download summary"><article><strong data-total>0</strong><span>All titles</span></article><article><strong data-complete>0</strong><span>Saved offline</span></article><article><strong data-active>0</strong><span>In progress</span></article><article><strong data-storage>0 B</strong><span>Stored on device</span></article></div>',
  '<div class="vivid-native-downloads-toolbar">',
    '<label class="vivid-native-search"><span aria-hidden="true">⌕</span><input type="search" data-search placeholder="Search your downloads…" autocomplete="off" aria-label="Search downloads"></label>',
    '<div class="vivid-native-filter-row" role="group" aria-label="Filter downloads"><button type="button" data-filter="all" aria-pressed="true">All</button><button type="button" data-filter="active" aria-pressed="false">Downloading</button><button type="button" data-filter="completed" aria-pressed="false">Downloaded</button><button type="button" data-filter="attention" aria-pressed="false">Needs attention</button></div>',
    '<div class="vivid-native-library-actions"><label class="vivid-native-sort">Sort <select data-sort aria-label="Sort downloads"><option value="recent">Recently updated</option><option value="title">Title A–Z</option><option value="largest">Largest first</option></select></label><button type="button" data-select-all>Select all</button><button type="button" data-delete-selected disabled>Delete selected</button><button type="button" data-delete-completed>Clear completed</button></div>',
  '</div>',
  '<p class="vivid-native-downloads-status" role="status" aria-live="polite" data-status>Loading your downloads…</p><div class="vivid-native-downloads-list" data-list></div>'
].join("");
root.appendChild(section);
if (heading) heading.querySelector(".offline-intro")?.replaceChildren(document.createTextNode("Your personal offline movie and series library."));
if (notice) notice.textContent = "Downloads are saved on this device. Open a completed title to continue watching offline.";
for (const selector of ["#desktop-download-search",".offline-summary","#offline-continue-section","#offline-library-tools",".offline-list-section","#offline-player-section","#offline-title-dialog","#offline-open-local-file","#offline-footnote"]) {
  const node = document.querySelector(selector);
  if (node) node.hidden = true;
}
document.body.classList.add("vivid-native-downloads-enabled");
const listNode = section.querySelector("[data-list]");
const statusNode = section.querySelector("[data-status]");
const searchNode = section.querySelector("[data-search]");
const sortNode = section.querySelector("[data-sort]");
const selected = new Set();
const previousBytes = new Map();
let busy = false;
let filter = "all";
let currentItems = [];
const isComplete = item => stateName(item.state) === "completed";
const isPaused = item => ["paused","stopped","failed"].includes(stateName(item.state));
function stateLabel(item) {
  const state = stateName(item.state);
  return ({completed:"Ready to watch",failed:"Download failed",paused:"Paused",stopped:"Paused",queued:"Waiting in queue",finding:"Finding sources",checking:"Checking files",downloading:"Downloading",removing:"Removing"})[state] || state.charAt(0).toUpperCase() + state.slice(1);
}
function itemSpeed(item) {
  const bytes = Number(item.bytesDownloaded) || 0;
  const now = Date.now();
  const prior = previousBytes.get(item.id);
  previousBytes.set(item.id, {bytes, now});
  if (Number(item.speedBps) > 0) return Number(item.speedBps);
  if (!prior || now <= prior.now || bytes <= prior.bytes) return 0;
  return (bytes - prior.bytes) * 1000 / (now - prior.now);
}
function visibleItems(items) {
  const query = searchNode.value.trim().toLowerCase();
  let result = items.filter(item => {
    const state = stateName(item.state);
    const matchesFilter = filter === "all" ||
      (filter === "completed" && state === "completed") ||
      (filter === "active" && !["completed","failed","paused","stopped","removing"].includes(state)) ||
      (filter === "attention" && ["failed","paused","stopped"].includes(state));
    const text = [item.title,item.year,item.episodeLabel,item.quality,item.sourceName].join(" ").toLowerCase();
    return matchesFilter && (!query || text.includes(query));
  });
  if (sortNode.value === "title") result.sort((a,b) => String(a.title).localeCompare(String(b.title)));
  if (sortNode.value === "largest") result.sort((a,b) => (Number(b.totalBytes)||Number(b.bytesDownloaded)||0) - (Number(a.totalBytes)||Number(a.bytesDownloaded)||0));
  return result;
}
function render(items) {
  const complete = items.filter(isComplete);
  const active = items.filter(item => !isComplete(item) && !isPaused(item));
  const storedBytes = complete.reduce((sum,item) => sum + Math.max(Number(item.totalBytes)||0,Number(item.bytesDownloaded)||0),0);
  section.querySelector("[data-total]").textContent = String(items.length);
  section.querySelector("[data-complete]").textContent = String(complete.length);
  section.querySelector("[data-active]").textContent = String(active.length);
  section.querySelector("[data-storage]").textContent = formatBytes(storedBytes);
  const shown = visibleItems(items);
  const visibleIds = new Set(shown.map(item => item.id));
  for (const id of [...selected]) if (!visibleIds.has(id)) selected.delete(id);
  section.querySelector("[data-delete-selected]").disabled = selected.size === 0;
  section.querySelector("[data-select-all]").textContent = shown.length && shown.every(item => selected.has(item.id)) ? "Deselect all" : "Select all";
  if (!items.length) {
    listNode.innerHTML = '<div class="vivid-native-empty"><span aria-hidden="true">↓</span><h3>Your offline library is waiting</h3><p>Find a movie or episode, choose a release, and download it. Your completed titles will appear here.</p><a href="discover.html">Explore Vivid Cinema</a></div>';
    return;
  }
  if (!shown.length) {
    listNode.innerHTML = '<div class="vivid-native-empty vivid-native-empty--compact"><h3>No matching downloads</h3><p>Try another search or change the filter.</p></div>';
    return;
  }
  listNode.innerHTML = shown.map(item => {
    const state = stateName(item.state);
    const complete = state === "completed";
    const paused = isPaused(item);
    const percent = Math.max(0,Math.min(100,Number(item.percent)||0));
    const poster = item.posterUrl ? '<img src="' + escapeHtml(item.posterUrl) + '" alt="" loading="lazy" decoding="async">' : '<div class="vivid-native-download-placeholder">V</div>';
    const meta = [item.year,item.episodeLabel,item.quality,item.sourceName].filter(Boolean).join(" · ");
    const bytes = Number(item.bytesDownloaded)||0;
    const total = Number(item.totalBytes)||0;
    const size = total > 0 ? formatBytes(bytes) + " / " + formatBytes(total) : formatBytes(bytes);
    const speed = itemSpeed(item);
    const progress = complete ? "" : '<div class="vivid-native-download-track" role="progressbar" aria-label="Download progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(percent) + '"><span style="width:' + percent + '%"></span></div>';
    const actions = complete
      ? '<button type="button" class="vivid-native-primary" data-play>Watch offline</button>'
      : paused
        ? '<button type="button" class="vivid-native-primary" data-resume>' + (state === "failed" ? "Retry download" : "Resume") + '</button>'
        : '<button type="button" class="vivid-native-primary" data-pause>Pause</button>';
    return '<article class="vivid-native-download-card" data-id="' + escapeHtml(item.id) + '" data-state="' + escapeHtml(state) + '">' +
      '<label class="vivid-native-select" aria-label="Select ' + escapeHtml(item.title) + '"><input type="checkbox" data-select ' + (selected.has(item.id) ? "checked" : "") + '><span></span></label>' +
      '<div class="vivid-native-download-art">' + poster + '</div>' +
      '<div class="vivid-native-download-info"><div class="vivid-native-download-title-row"><h3>' + escapeHtml(item.title) + '</h3><span class="vivid-native-state-badge">' + escapeHtml(stateLabel(item)) + '</span></div>' +
      '<p class="vivid-native-download-meta">' + escapeHtml(meta || "Vivid Cinema") + '</p>' +
      (complete ? '<div class="vivid-native-complete-line"><span aria-hidden="true">✓</span> Available offline</div>' : progress) +
      '<div class="vivid-native-download-details"><span>' + escapeHtml(size) + '</span>' +
      (speed > 0 && !complete ? '<span>' + escapeHtml(formatBytes(speed)) + '/s</span>' : '') +
      (Number(item.peers)>0 ? '<span>' + Number(item.peers) + ' peers</span>' : '') + '</div>' +
      '<div class="vivid-native-download-actions">' + actions + '<button type="button" data-remove>Remove</button></div>' +
      (item.failureReason ? '<p class="vivid-native-download-error">' + escapeHtml(item.failureReason) + '</p>' : '') +
      '</div></article>';
  }).join("");
}
async function refresh() {
  if (busy || document.hidden) return;
  busy = true;
  try {
    currentItems = JSON.parse(bridge.getDownloads() || "[]");
    if (!Array.isArray(currentItems)) currentItems = [];
    render(currentItems);
    statusNode.textContent = currentItems.length ? currentItems.length + " title" + (currentItems.length === 1 ? "" : "s") + " in your offline library" : "No downloads yet.";
  } catch (error) {
    statusNode.textContent = error?.message || "Your downloads couldn't be loaded. Try refreshing.";
  } finally { busy = false; }
}
section.addEventListener("click", event => {
  const filterButton = event.target.closest("[data-filter]");
  if (filterButton) {
    filter = filterButton.dataset.filter;
    section.querySelectorAll("[data-filter]").forEach(button => button.setAttribute("aria-pressed", String(button === filterButton)));
    render(currentItems);
    return;
  }
  if (event.target.closest("[data-refresh]")) { void refresh(); return; }
  if (event.target.closest("[data-select-all]")) {
    const shown = visibleItems(currentItems);
    const allSelected = shown.length > 0 && shown.every(item => selected.has(item.id));
    shown.forEach(item => allSelected ? selected.delete(item.id) : selected.add(item.id));
    render(currentItems);
    return;
  }
  if (event.target.closest("[data-delete-selected]")) {
    if (!selected.size || !window.confirm("Remove " + selected.size + " selected download(s) from this device?")) return;
    [...selected].forEach(id => bridge.removeDownload(id));
    selected.clear();
    window.setTimeout(() => void refresh(), 350);
    return;
  }
  if (event.target.closest("[data-delete-completed]")) {
    const completed = currentItems.filter(isComplete);
    if (!completed.length || !window.confirm("Remove all " + completed.length + " completed downloads from this device?")) return;
    completed.forEach(item => bridge.removeDownload(item.id));
    window.setTimeout(() => void refresh(), 350);
    return;
  }
  const card = event.target.closest("[data-id]");
  if (!card) return;
  const item = currentItems.find(value => value.id === card.dataset.id);
  if (!item) return;
  if (event.target.closest("[data-pause]")) bridge.pauseDownload(item.id);
  else if (event.target.closest("[data-resume]")) bridge.resumeDownload(item.id);
  else if (event.target.closest("[data-remove]")) {
    if (!window.confirm("Remove " + item.title + " from your downloads?")) return;
    bridge.removeDownload(item.id);
    selected.delete(item.id);
  } else if (event.target.closest("[data-play]")) bridge.playOffline(item.id);
  window.setTimeout(() => void refresh(), 300);
});
section.addEventListener("change", event => {
  if (event.target.matches("[data-select]")) {
    const card = event.target.closest("[data-id]");
    if (!card) return;
    if (event.target.checked) selected.add(card.dataset.id);
    else selected.delete(card.dataset.id);
    section.querySelector("[data-delete-selected]").disabled = selected.size === 0;
  }
});
searchNode.addEventListener("input", () => render(currentItems));
sortNode.addEventListener("change", () => render(currentItems));
document.addEventListener("visibilitychange", () => { if (!document.hidden) void refresh(); });
void refresh();
const refreshHandle = window.setInterval(() => void refresh(), 2500);
window.addEventListener("pagehide", () => window.clearInterval(refreshHandle), { once: true });
