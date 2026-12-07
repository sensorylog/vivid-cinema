import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DownloadControlPlane, DownloadControlPlaneError } from "./download-control-plane.mjs";
import { signDownloadRightsGrant } from "./rights-grant.mjs";

class FakeDatabase {
  constructor() {
    this.row = null;
    this.insertParams = null;
  }

  async query(sql, params = []) {
    if (String(sql).includes("idempotency_key = $2")) return { rows: [] };
    if (String(sql).startsWith("UPDATE vivid_download_jobs SET info_hash=$2, file_name=$3")) {
      Object.assign(this.row, {
        info_hash: params[1],
        file_name: params[2],
        file_relative_path: params[3],
        file_size: params[4]
      });
      return { rows: [this.row] };
    }
    if (String(sql).startsWith("UPDATE vivid_download_jobs SET info_hash=$2, gopeed_task_id=$3")) {
      Object.assign(this.row, {
        info_hash: params[1],
        gopeed_task_id: params[2],
        file_name: params[3],
        file_relative_path: params[4],
        file_size: params[5],
        state: "queued"
      });
      return { rows: [this.row] };
    }
    return { rows: [] };
  }

  async connect() {
    return {
      query: async (sql, params = []) => {
        const statement = String(sql);
        if (statement.startsWith("SELECT * FROM vivid_download_jobs WHERE owner_id = $1 AND idempotency_key = $2 FOR UPDATE")) {
          return { rows: [] };
        }
        if (statement.startsWith("SELECT COUNT(*)")) return { rows: [{ count: 0 }] };
        if (statement.startsWith("SELECT COALESCE(SUM(")) return { rows: [{ bytes: "0" }] };
        if (statement.startsWith("UPDATE vivid_download_jobs SET info_hash=$2, file_name=$3")) {
          Object.assign(this.row, {
            info_hash: params[1],
            file_name: params[2],
            file_relative_path: params[3],
            file_size: params[4]
          });
          return { rows: [this.row] };
        }
        if (statement.startsWith("INSERT INTO vivid_download_jobs")) {
          this.insertParams = params;
          this.row = {
            id: params[0],
            owner_id: params[1],
            idempotency_key: params[2],
            selected_file_index: params[3],
            media_kind: params[4],
            output_dir: params[5],
            state: "resolving",
            info_hash: "pending",
            file_name: "pending",
            file_relative_path: "pending",
            file_size: 1,
            downloaded_bytes: 0,
            download_speed: 0,
            created_at: new Date(),
            expires_at: new Date(Date.now() + params[6] * 3_600_000)
          };
          return { rows: [this.row] };
        }
        return { rows: [] };
      },
      release() {}
    };
  }
}

test("creates a durable job with a UUID, one selected file and a private output directory", async () => {
  const storageRoot = await mkdtemp(path.join(os.tmpdir(), "vivid-download-control-"));
  const db = new FakeDatabase();
  const rightsSecret = "vivid-download-rights-test-secret-with-more-than-32-bytes";
  const rightsGrant = signDownloadRightsGrant({
    ownerId: "firebase-user-1",
    contentId: "movie-123",
    mediaKind: "movie",
    infoHash: "a".repeat(40),
    fileIndex: 0,
    sourceId: "vivid-owned-library",
    secret: rightsSecret
  });
  let received;
  const gopeed = {
    async resolveMagnet() {
      return {
        id: "resolve-1",
        hash: "a".repeat(40),
        files: [
          { index: 0, name: "movie.mkv", path: "Movie/movie.mkv", size: 1024 * 1024 },
          { index: 1, name: "sample.txt", path: "Movie/sample.txt", size: 128 }
        ]
      };
    },
    async createSingleFileTask(resolved, selectedFileIndex, options) {
      received = { resolved, selectedFileIndex, options };
      return { id: "gopeed-task-1" };
    },
    async deleteTask() {}
  };
  try {
    const control = new DownloadControlPlane({
      db, gopeed, storageRoot, minFreeDiskBytes: 0,
      rightsSecret, allowedSourceIds: ["vivid-owned-library"]
    });
    await control.initialize();
    const job = await control.create("firebase-user-1", {
      magnet: "magnet:?xt=urn:btih:" + "a".repeat(40),
      selectedFileIndex: 0,
      mediaKind: "movie",
      idempotencyKey: "movie-job-0001",
      contentId: "movie-123",
      rightsGrant
    });

    assert.match(job.id, /^[0-9a-f-]{36}$/i);
    assert.equal(job.state, "queued");
    assert.equal(job.fileName, "movie.mkv");
    assert.equal(received.selectedFileIndex, 0);
    assert.deepEqual(received.options, { outputDir: path.join(storageRoot, job.id) });
    assert.equal(db.insertParams.length, 7);
    assert.equal(db.insertParams[0], job.id);
    assert.equal(db.insertParams[1], "firebase-user-1");
    assert.equal(db.insertParams[2], "movie-job-0001");
    assert.equal(db.insertParams[3], 0);
    assert.equal(db.insertParams[4], "movie");
    assert.equal(db.insertParams[5], path.join(storageRoot, job.id));
    assert.equal(db.insertParams[6], 48);
  } finally {
    await rm(storageRoot, { recursive: true, force: true });
  }
});

test("does not allow a different account to read another owner's task", async () => {
  const db = { query: async () => ({ rows: [] }) };
  const control = new DownloadControlPlane({
    db,
    gopeed: {},
    storageRoot: path.join(os.tmpdir(), "vivid-download-control-owner-test"),
    minFreeDiskBytes: 0,
    rightsSecret: "vivid-download-rights-test-secret-with-more-than-32-bytes"
  });
  await assert.rejects(() => control.get("different-user", "00000000-0000-4000-8000-000000000001"), error =>
    error instanceof DownloadControlPlaneError && error.status === 404);
});

test("fails closed when a download has no server-issued rights grant", async () => {
  const storageRoot = await mkdtemp(path.join(os.tmpdir(), "vivid-download-rights-"));
  const db = new FakeDatabase();
  let taskCreated = false;
  const gopeed = {
    async resolveMagnet() {
      return {
        id: "resolve-rights",
        hash: "c".repeat(40),
        files: [{ index: 0, name: "movie.mkv", path: "Movie/movie.mkv", size: 1024 }]
      };
    },
    async createSingleFileTask() { taskCreated = true; return { id: "should-not-exist" }; }
  };
  try {
    const control = new DownloadControlPlane({
      db,
      gopeed,
      storageRoot,
      minFreeDiskBytes: 0,
      rightsSecret: "vivid-download-rights-test-secret-with-more-than-32-bytes",
      allowedSourceIds: ["vivid-owned-library"]
    });
    await control.initialize();
    await assert.rejects(() => control.create("firebase-user-1", {
      magnet: "magnet:?xt=urn:btih:" + "c".repeat(40),
      selectedFileIndex: 0,
      mediaKind: "movie",
      idempotencyKey: "movie-job-unauthorized",
      contentId: "movie-123"
    }), error => error instanceof DownloadControlPlaneError &&
      error.status === 403 && error.code === "download-rights-not-authorized");
    assert.equal(taskCreated, false);
  } finally {
    await rm(storageRoot, { recursive: true, force: true });
  }
});
