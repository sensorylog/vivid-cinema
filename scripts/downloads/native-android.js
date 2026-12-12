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
const stateName = value => {
  if (typeof value === "string") return value;
  return ({0:"queued",1:"paused",2:"downloading",3:"completed",4:"failed",5:"removing",7:"queued"})[Number(value)] || "queued";
};
const section = document.createElement("section");
section.className = "vivid-native-downloads";
section.innerHTML = '<div class="vivid-native-downloads-head"><div><p>VIVID CINEMA · ANDROID</p><h2>Your downloads</h2><span>Transfers continue in the background. Completed titles are ready to watch offline.</span></div><button type="button" data-refresh>Refresh</button></div><p class="vivid-native-downloads-status" role="status" aria-live="polite" data-status>Loading your downloads…</p><div class="vivid-native-downloads-list" data-list></div>';
root?.appendChild(section);
if (notice) notice.textContent = "Your movie and episode downloads, powered by Vivid's native Android download engine.";
for (const selector of ["#desktop-download-search",".offline-summary","#offline-continue-section","#offline-library-tools",".offline-list-section","#offline-player-section","#offline-title-dialog","#offline-open-local-file","#offline-footnote"]) {
  const node = document.querySelector(selector);
  if (node) node.hidden = true;
}
document.body.classList.add("vivid-native-downloads-enabled");
const listNode = section.querySelector("[data-list]");
const statusNode = section.querySelector("[data-status]");
let busy = false;
async function refresh() {
  if (busy) return;
  busy = true;
  try {
    const items = JSON.parse(bridge.getDownloads() || "[]");
    statusNode.textContent = items.length ? items.length + " saved or active download" + (items.length === 1 ? "" : "s") : "No downloads yet. Open a title, choose Download, then select a release quality.";
    listNode.innerHTML = items.map(item => {
      const state = stateName(item.state);
      const percent = Math.max(0, Math.min(100, Number(item.percent) || 0));
      const complete = state === "completed";
      const paused = state === "paused" || state === "failed" || state === "stopped";
      const poster = item.posterUrl ? '<img src="' + escapeHtml(item.posterUrl) + '" alt="" loading="lazy">' : '<div class="vivid-native-download-placeholder">V</div>';
      const episode = item.episodeLabel ? " · " + escapeHtml(item.episodeLabel) : "";
      const status = complete ? "Ready offline" : state === "failed" ? "Download failed" : state === "paused" ? "Paused" : state === "queued" ? "Waiting in queue" : state === "finding" ? "Finding peers" : state === "downloading" ? "Downloading" : state;
      const speed = Number(item.speedBps) > 0 ? " · " + formatBytes(item.speedBps) + "/s" : "";
      const size = Number(item.totalBytes) > 0 ? formatBytes(item.bytesDownloaded) + " / " + formatBytes(item.totalBytes) : formatBytes(item.bytesDownloaded);
      return '<article class="vivid-native-download-card" data-id="' + escapeHtml(item.id) + '">' +
        '<div class="vivid-native-download-art">' + poster + '</div>' +
        '<div class="vivid-native-download-info"><h3>' + escapeHtml(item.title) + '</h3>' +
        '<p>' + escapeHtml(item.year || "") + episode + ' · ' + escapeHtml(item.quality || "Auto") + ' · ' + escapeHtml(item.sourceName || "Vivid source") + '</p>' +
        '<div class="vivid-native-download-state"><span>' + escapeHtml(status) + '</span><strong>' + Math.round(percent) + '%</strong></div>' +
        '<div class="vivid-native-download-track"><span style="width:' + percent + '%"></span></div>' +
        '<small>' + escapeHtml(size + speed) + (item.peers ? " · " + Number(item.peers) + " peers" : "") + '</small>' +
        '<div class="vivid-native-download-actions">' +
        (complete ? '<button type="button" data-play>Watch offline</button>' : paused ? '<button type="button" data-resume>Resume</button>' : '<button type="button" data-pause>Pause</button>') +
        '<button type="button" data-remove>Remove</button></div>' +
        (item.failureReason ? '<small class="vivid-native-download-error">' + escapeHtml(item.failureReason) + '</small>' : '') +
        '</div></article>';
    }).join("");
  } catch (error) {
    statusNode.textContent = error?.message || "Could not read downloads.";
  } finally {
    busy = false;
  }
}
section.addEventListener("click", event => {
  const card = event.target.closest("[data-id]");
  if (!card) return;
  const id = card.dataset.id;
  if (event.target.closest("[data-pause]")) bridge.pauseDownload(id);
  if (event.target.closest("[data-resume]")) bridge.resumeDownload(id);
  if (event.target.closest("[data-remove]")) bridge.removeDownload(id);
  if (event.target.closest("[data-play]")) bridge.playOffline(id);
  void refresh();
});
section.querySelector("[data-refresh]")?.addEventListener("click", () => void refresh());
void refresh();
window.setInterval(() => void refresh(), 1300);
