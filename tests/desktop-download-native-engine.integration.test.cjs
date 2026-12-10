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

test("aria2 and libtorrent recover partial data across engines in both directions", {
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

  const adapters = [];
  const swarms = [];
  const startSwarm = async () => {
    const tracker = new TrackerServer({ udp: false, http: true, ws: false, stats: false });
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
    let seeder;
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
    assert.ok(decodeURIComponent(torrent.magnetURI).includes(trackerUrl), "seed magnet must advertise the local HTTP tracker");
    const swarm = { tracker, seeder, torrent, trackerUrl, closed: false };
    swarms.push(swarm);
    return swarm;
  };
  const closeSwarm = async swarm => {
    if (!swarm || swarm.closed) return;
    swarm.closed = true;
    try { await new Promise(resolve => { try { swarm.seeder.destroy(resolve); } catch { resolve(); } }); } catch {}
    try { swarm.tracker.http?.closeAllConnections?.(); } catch {}
    try { await new Promise(resolve => { try { swarm.tracker.close(resolve); } catch { resolve(); } }); } catch {}
  };
  try {
    let swarm = await startSwarm();
    let torrent = swarm.torrent;
    const originalInfoHash = torrent.infoHash;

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
    // A tracker retains disconnected peers until their announce lease expires.
    // Use a fresh isolated swarm for each engine handoff so the next engine
    // cannot be offered a stale peer from the previous transfer.
    await closeSwarm(swarm);
    swarm = await startSwarm();
    torrent = swarm.torrent;
    assert.equal(torrent.infoHash, originalInfoHash, "isolated seed swarms must expose the same torrent payload");

    const sharedPath = aria2Path;
    const sharedFile = path.join(sharedPath, path.basename(source));
    // The fixture tracker binds only to loopback. Keep this worker on the same
    // interface so Windows does not try to announce through unrelated adapters.
    const libtorrent = new LibtorrentAdapter({ resourcesPath, listenInterfaces: "127.0.0.1:0" });
    adapters.push(libtorrent);

    // Simulate a partial file left by aria2, then let libtorrent hash-check
    // and continue it without trusting the previous engine's resume metadata.
    const aria2Partial = Buffer.from(payload.subarray(0, payload.length / 2));
    aria2Partial[0] ^= 0xff; // force a bad piece to be discarded and re-downloaded
    await fs.writeFile(sharedFile, aria2Partial);
    const libtorrentHandle = await libtorrent.start({
      id: "libtorrent-cross-engine-resume", magnet: torrent.magnetURI,
      downloadPath: sharedPath, needsRescan: true, media: { media_type: "movie" }
    });
    await waitForDownload(
      libtorrent, libtorrentHandle, sharedFile,
      payload.length, "libtorrent recovery of aria2 partial data"
    );
    await libtorrent.cancel(libtorrentHandle);
    await closeSwarm(swarm);
    swarm = await startSwarm();
    torrent = swarm.torrent;
    assert.equal(torrent.infoHash, originalInfoHash, "isolated seed swarms must expose the same torrent payload");

    // Repeat in the opposite direction: aria2 must verify and resume data
    // produced by libtorrent rather than relying on its old in-memory task.
    const libtorrentPartial = Buffer.from(payload.subarray(0, payload.length / 2));
    libtorrentPartial[0] ^= 0xff;
    await fs.writeFile(sharedFile, libtorrentPartial);
    const aria2ResumeHandle = await aria2.start({
      id: "aria2-cross-engine-resume", magnet: torrent.magnetURI,
      downloadPath: sharedPath, needsRescan: true, media: { media_type: "movie" }
    });
    await waitForDownload(
      aria2, aria2ResumeHandle, sharedFile,
      payload.length, "aria2 recovery of libtorrent partial data"
    );
    await aria2.cancel(aria2ResumeHandle);

    const finalData = await fs.readFile(sharedFile);
    assert.deepEqual(finalData, payload, "cross-engine recovery must reproduce the exact seeded payload");
  } finally {
    for (const adapter of adapters.reverse()) {
      try { await adapter.close(); } catch {}
    }
    for (const swarm of swarms.reverse()) await closeSwarm(swarm);
    await fs.rm(root, { recursive: true, force: true });
  }
});
