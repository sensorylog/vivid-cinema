import test from "node:test";
import assert from "node:assert/strict";
import {
  parseReleaseCodec,
  rankTitleDownloadResults
} from "../scripts/downloads/title-download-discovery.js";

test("release codec detection identifies common Android video codecs", () => {
  assert.equal(parseReleaseCodec("Film.1080p.WEB-DL.x264"), "H.264 / AVC");
  assert.equal(parseReleaseCodec("Film.1080p.WEB-DL.HEVC.x265"), "HEVC / H.265");
  assert.equal(parseReleaseCodec("Film.2160p.AV1"), "AV1");
  assert.equal(parseReleaseCodec("Film.1080p.VP9"), "VP9");
  assert.equal(parseReleaseCodec("Film.1080p.WEB-DL"), "Unknown");
});

test("H.264 is preferred only after swarm health and quality are equal", () => {
  const ranked = rankTitleDownloadResults([
    { title: "Film.1080p.HEVC.x265", infoHash: "a", seeds: 12, peers: 3 },
    { title: "Film.1080p.H264.x264", infoHash: "b", seeds: 12, peers: 3 },
    { title: "Film.1080p.HEVC.x265", infoHash: "c", seeds: 40, peers: 4 },
    { title: "Film.720p.H264.x264", infoHash: "d", seeds: 12, peers: 3 }
  ]);
  assert.equal(ranked[0].infoHash, "c");
  assert.equal(ranked[1].infoHash, "b");
  assert.equal(ranked[1].codec, "H.264 / AVC");
  assert.equal(ranked[2].infoHash, "a");
  assert.equal(ranked[3].infoHash, "d");
});
