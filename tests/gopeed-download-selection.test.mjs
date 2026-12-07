import assert from "node:assert/strict";
import test from "node:test";
import { selectSingleVideoFile } from "../../scripts/downloads/gopeed-download-selection.js";

test("selects the exact requested episode from a multi-episode torrent", () => {
  const files = [
    { index: 0, name: "Show.S01E01.1080p.mkv", size: 900 },
    { index: 1, name: "Show.S01E02.1080p.mkv", size: 950 },
    { index: 2, name: "Show.S01E02.sample.mkv", size: 30 }
  ];
  assert.equal(selectSingleVideoFile(files, { mediaKind: "episode", season: 1, episode: 2 }).index, 1);
});

test("does not guess between multiple episode files when coordinates do not match", () => {
  const files = [
    { index: 0, name: "Show.S01E01.mkv", size: 900 },
    { index: 1, name: "Show.S01E02.mkv", size: 950 }
  ];
  assert.equal(selectSingleVideoFile(files, { mediaKind: "episode", season: 2, episode: 4 }), null);
});

test("allows the sole video file in an episode torrent without season markers", () => {
  const files = [{ index: 3, name: "Episode 04.mkv", size: 950 }];
  assert.equal(selectSingleVideoFile(files, { mediaKind: "episode", season: 1, episode: 4 }).index, 3);
});

test("selects the largest feature video and ignores samples and extras for movies", () => {
  const files = [
    { index: 0, name: "Movie.sample.mkv", size: 100 },
    { index: 1, name: "Movie-trailer.mp4", size: 200 },
    { index: 2, name: "Movie.1080p.mkv", size: 8000 },
    { index: 3, name: "Movie-extra-feature.mkv", size: 300 }
  ];
  assert.equal(selectSingleVideoFile(files, { mediaKind: "movie" }).index, 2);
});

test("rejects empty, invalid and non-video file lists", () => {
  assert.equal(selectSingleVideoFile([], { mediaKind: "movie" }), null);
  assert.equal(selectSingleVideoFile([{ index: 0, name: "notes.txt", size: 1 }], { mediaKind: "movie" }), null);
  assert.equal(selectSingleVideoFile([{ index: 0, name: "movie.mkv", size: 1 }], { mediaKind: "season" }), null);
});
