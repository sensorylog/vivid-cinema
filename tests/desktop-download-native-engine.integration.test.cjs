"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const requireDesktop = createRequire(path.resolve(__dirname, "../desktop/package.json"));
const WebTorrent = requireDesktop("webtorrent");
const { Server: TrackerServer } = requireDesktop("bittorrent-tracker");
const { Aria2Adapter } = require("../desktop/aria2-download-adapter.cjs");
const { LibtorrentAdapter } = require("../desktop/libtorrent-download-adapter.cjs");

const repoRoot = path.resolve(__dirname, "..");
const resourcesPath = path.join(repoRoot, "resources");
const aria2Binary = path.join(resourcesPath, "download-engines", "aria2", "aria2c.exe");
const libtorrentWorker = path.join(resourcesPath, "download-engines", "libtorrent", "vivid-libtorrent-worker.exe");
const shouldRun = process.platform === "win32" && fsSync.existsSync(aria2Binary) && fsSync.existsSync(libtorrentWorker);

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitForDownload(adapter, handle, destination, expectedBytes, label) {
  const deadline = Date.now() + 60000;
  let latest = null;
  while (Date.now() < deadline) {
    latest = await adapter.getStatus(handle);
    if (latest.status === "error") throw new Error(label + " failed: " + (latest.error || "unknown engine error"));
    if (Number(latest.progress) >= 1 || ["complete", 4, 5].includes(latest.status)) {
      try {
        const stat = await fs.stat(destination);
        if (stat.size === expectedBytes) return latest;
      } catch {}
    }
    await delay(250);
  }
  throw new Error(label + " timed out: " + JSON.stringify(latest));
}

test("aria2 and libtorrent independently download a local seeded torrent", {
  skip: !shouldRun,
  timeout: 150000
}, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vivid-native-engine-transfer-"));
  const source = path.join(root, "Vivid.Native.Integration.mp4");
  const payload = Buffer.alloc(4 * 1024 * 1024);
  for (let index = 0; index < payload.length; index += 1) {
    payload[index] = (index * 17 + Math.floor(index / 127)) % 251;
  }
  await fs.writeFile(source, payload);

  let tracker;
  let seeder;
  const adapters = [];
  try {
    tracker = new TrackerServer({ udp: false, http: true, ws: false, stats: false });
    const port = await new Promise((resolve, reject) => {
      tracker.once("error", reject);
      tracker.listen(0, "127.0.0.1", () => {
        const address = tracker.http?.address();
        if (!address || typeof address.port !== "number") return reject(new Error("Local tracker did not bind."));
        resolve(address.port);
      });
    });
    const trackerUrl = "http://127.0.0.1:" + port + "/announce";

    const originalUtpSupport = WebTorrent.UTP_SUPPORT;
    let torrent;
    try {
      WebTorrent.UTP_SUPPORT = false;
      seeder = new WebTorrent({ dht: false, utp: false, tracker: { announce: [trackerUrl] } });
      torrent = await new Promise((resolve, reject) => {
        seeder.once("error", reject);
        const created = seeder.seed(source, { announce: [trackerUrl], name: path.basename(source) }, resolve);
        created.once("error", reject);
      });
    } finally {
      WebTorrent.UTP_SUPPORT = originalUtpSupport;
    }
    assert.match(torrent.magnetURI, /^magnet:\?xt=urn:btih:/);

    const aria2Path = path.join(root, "aria2-download");
    const aria2 = new Aria2Adapter({
      resourcesPath, userDataPath: path.join(root, "aria2-state")
    });
    adapters.push(aria2);
    const aria2Handle = await aria2.start({
      id: "aria2-local-transfer", magnet: torrent.magnetURI,
      downloadPath: aria2Path, media: { media_type: "movie" }
    });
    await waitForDownload(
      aria2, aria2Handle, path.join(aria2Path, path.basename(source)),
      payload.length, "aria2 local transfer"
    );
    await aria2.cancel(aria2Handle);

    const libtorrentPath = path.join(root, "libtorrent-download");
    const libtorrent = new LibtorrentAdapter({ resourcesPath });
    adapters.push(libtorrent);
    const libtorrentHandle = await libtorrent.start({
      id: "libtorrent-local-transfer", magnet: torrent.magnetURI,
      downloadPath: libtorrentPath, media: { media_type: "movie" }
    });
    await waitForDownload(
      libtorrent, libtorrentHandle, path.join(libtorrentPath, path.basename(source)),
      payload.length, "libtorrent local transfer"
    );
    await libtorrent.cancel(libtorrentHandle);

    const aria2Data = await fs.readFile(path.join(aria2Path, path.basename(source)));
    const libtorrentData = await fs.readFile(path.join(libtorrentPath, path.basename(source)));
    assert.deepEqual(aria2Data, payload, "aria2 output must match the seeded payload");
    assert.deepEqual(libtorrentData, payload, "libtorrent output must match the seeded payload");
  } finally {
    for (const adapter of adapters.reverse()) {
      try { await adapter.close(); } catch {}
    }
    if (seeder) await new Promise(resolve => {
      try { seeder.destroy(resolve); } catch { resolve(); }
    });
    if (tracker) {
      try { tracker.http?.closeAllConnections?.(); } catch {}
      await new Promise(resolve => {
        try { tracker.close(resolve); } catch { resolve(); }
      });
    }
    await fs.rm(root, { recursive: true, force: true });
  }
});
