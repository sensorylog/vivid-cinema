import { randomBytes, randomUUID, createHash } from "node:crypto";
import path from "node:path";
import { mkdir, realpath, rm, stat, statfs } from "node:fs/promises";
import { verifyDownloadRightsGrant } from "./rights-grant.mjs";

const ACTIVE_STATES = new Set(["resolving", "queued", "downloading", "verifying"]);
const VIDEO_EXTENSION = /\.(?:mp4|m4v|mkv|webm|mov|ogv|avi|ts|m2ts|mpg|mpeg|flv|3gp)$/i;

function safeRelativePath(value) {
  const input = String(value || "").replace(/\\/g, "/");
  if (!input || input.startsWith("/") || /^[a-z]:/i.test(input) || input.includes("\0")) return null;
  const parts = input.split("/");
  if (parts.some(part => !part || part === "." || part === "..")) return null;
  return parts.join(path.sep);
}

function statusFor(task) {
  switch (String(task?.status || "").toLowerCase()) {
    case "done": return "verifying";
    case "running": return "downloading";
    case "ready":
    case "wait": return "queued";
    case "pause": return "queued";
    case "error": return "failed";
    default: return "downloading";
  }
}

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export class DownloadControlPlaneError extends Error {
  constructor(message, status = 500, code = "download-service-error") {
    super(message);
    this.name = "DownloadControlPlaneError";
    this.status = status;
    this.code = code;
  }
}

export class DownloadControlPlane {
  constructor({ db, gopeed, storageRoot, maxMoviePerDay = 1, maxEpisodesPerDay = 3, maxTotalPerDay = 4, maxActivePerUser = 2, maxActiveGlobal = 3, retentionHours = 6, maxFileBytes = 50 * 1024 * 1024 * 1024, minFreeDiskBytes = 1024 * 1024 * 1024, maxTaskHours = 48, rightsSecret, allowedSourceIds = [] }) {
    if (!db?.query || !gopeed || typeof storageRoot !== "string" || !path.isAbsolute(storageRoot)) {
      throw new Error("Database, Gopeed client, and an absolute persistent storage root are required.");
    }
    if (typeof rightsSecret !== "string" || Buffer.byteLength(rightsSecret, "utf8") < 32) {
      throw new Error("VIVID_DOWNLOAD_RIGHTS_SECRET must be at least 32 bytes.");
    }
    this.db = db;
    this.gopeed = gopeed;
    this.rightsSecret = rightsSecret;
    this.allowedSourceIds = [...new Set(allowedSourceIds.map(value => String(value).trim().toLowerCase()).filter(Boolean))];
    this.storageRoot = path.resolve(storageRoot);
    this.maxMoviePerDay = Math.max(0, Number(maxMoviePerDay) || 1);
    this.maxEpisodesPerDay = Math.max(0, Number(maxEpisodesPerDay) || 3);
    this.maxTotalPerDay = Math.max(1, Number(maxTotalPerDay) || 4);
    this.maxActivePerUser = Math.max(1, Number(maxActivePerUser) || 2);
    this.maxActiveGlobal = Math.max(1, Number(maxActiveGlobal) || 3);
    this.retentionHours = Math.max(1, Math.min(24, Number(retentionHours) || 6));
    this.maxFileBytes = Math.max(1, Number(maxFileBytes) || 50 * 1024 * 1024 * 1024);
    const minimumFree = Number(minFreeDiskBytes);
    this.minFreeDiskBytes = Number.isFinite(minimumFree) ? Math.max(0, minimumFree) : 1024 * 1024 * 1024;
    this.maxTaskHours = Math.max(1, Math.min(72, Number(maxTaskHours) || 48));
  }

  async initialize() {
    await mkdir(this.storageRoot, { recursive: true, mode: 0o700 });
    const resolvedRoot = await realpath(this.storageRoot);
    if (resolvedRoot !== this.storageRoot) this.storageRoot = resolvedRoot;
  }

  async resolve(ownerId, magnet) {
    this.#requireOwner(ownerId);
    const resolved = await this.gopeed.resolveMagnet(magnet);
    const files = resolved.files
      .filter(file => VIDEO_EXTENSION.test(file.name) && file.size > 0 && safeRelativePath(file.path || file.name))
      .map(({ index, name, path: filePath, size }) => ({ index, name, path: filePath || name, size }))
      .slice(0, 500);
    return { name: resolved.name, hash: resolved.hash, files };
  }

  async create(ownerId, { magnet, selectedFileIndex, mediaKind, idempotencyKey, contentId, rightsGrant }) {
    this.#requireOwner(ownerId);
    if (!["movie", "episode"].includes(mediaKind)) {
      throw new DownloadControlPlaneError("Choose a movie or a single episode.", 400, "invalid-media-kind");
    }
    if (!Number.isSafeInteger(selectedFileIndex) || selectedFileIndex < 0) {
      throw new DownloadControlPlaneError("Choose exactly one valid file.", 400, "invalid-file-selection");
    }
    const idem = String(idempotencyKey || "");
    const normalizedContentId = String(contentId || "").trim();
    if (!normalizedContentId || normalizedContentId.length > 128) {
      throw new DownloadControlPlaneError("A valid Vivid content ID is required.", 400, "invalid-content-id");
    }
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(idem)) {
      throw new DownloadControlPlaneError("A valid idempotency key is required.", 400, "invalid-idempotency-key");
    }

    const prior = await this.db.query(
      "SELECT * FROM vivid_download_jobs WHERE owner_id = $1 AND idempotency_key = $2",
      [ownerId, idem]
    );
    if (prior.rows[0]) return this.#publicJob(prior.rows[0]);

    const client = await this.db.connect();
    let jobId;
    let createdRow;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["vivid-download-storage"]);
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [ownerId]);
      const existing = await client.query(
        "SELECT * FROM vivid_download_jobs WHERE owner_id = $1 AND idempotency_key = $2 FOR UPDATE",
        [ownerId, idem]
      );
      if (existing.rows[0]) {
        await client.query("COMMIT");
        return this.#publicJob(existing.rows[0]);
      }
      const totalCount = await client.query(
        "SELECT COUNT(*)::int AS count FROM vivid_download_jobs WHERE owner_id = $1 AND created_at >= date_trunc('day', NOW()) AND (state IN ('resolving','queued','downloading','verifying','ready','expired') OR (state IN ('cancelled','failed') AND gopeed_task_id IS NOT NULL))",
        [ownerId]
      );
      if (totalCount.rows[0].count >= this.maxTotalPerDay) {
        throw new DownloadControlPlaneError("Your total daily download limit has been reached.", 429, "daily-total-quota-exceeded");
      }
      const activeCount = await client.query(
        "SELECT COUNT(*)::int AS count FROM vivid_download_jobs WHERE owner_id=$1 AND (state IN ('resolving','queued','downloading','verifying') OR (state='failed' AND gopeed_task_id IS NOT NULL))",
        [ownerId]
      );
      if (activeCount.rows[0].count >= this.maxActivePerUser) {
        throw new DownloadControlPlaneError("You already have the maximum number of active downloads.", 429, "active-download-limit");
      }
      const globalActiveCount = await client.query(
        "SELECT COUNT(*)::int AS count FROM vivid_download_jobs WHERE state IN ('resolving','queued','downloading','verifying') OR (state='failed' AND gopeed_task_id IS NOT NULL)"
      );
      if (globalActiveCount.rows[0].count >= this.maxActiveGlobal) {
        throw new DownloadControlPlaneError("The download service is at capacity. Try again shortly.", 429, "global-download-limit");
      }
      const quota = mediaKind === "movie" ? this.maxMoviePerDay : this.maxEpisodesPerDay;
      const count = await client.query(
        "SELECT COUNT(*)::int AS count FROM vivid_download_jobs WHERE owner_id = $1 AND media_kind = $2 AND created_at >= date_trunc('day', NOW()) AND (state IN ('resolving','queued','downloading','verifying','ready','expired') OR (state IN ('cancelled','failed') AND gopeed_task_id IS NOT NULL))",
        [ownerId, mediaKind]
      );
      if (count.rows[0].count >= quota) {
        throw new DownloadControlPlaneError("Your daily download limit has been reached.", 429, "daily-quota-exceeded");
      }
      jobId = randomUUID();
      const resolving = await client.query(
        `INSERT INTO vivid_download_jobs
          (id, owner_id, idempotency_key, info_hash, selected_file_index, media_kind,
           file_name, file_relative_path, file_size, output_dir, state, expires_at)
         VALUES ($1,$2,$3,'pending',$4,$5,'pending','pending',1,$6,'resolving',
           NOW() + ($7::int * INTERVAL '1 hour'))
         RETURNING *`,
        [jobId, ownerId, idem, selectedFileIndex, mediaKind, path.join(this.storageRoot, jobId), this.maxTaskHours]
      );
      createdRow = resolving.rows[0];
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    let createdTaskId = null;
    try {
      const resolved = await this.gopeed.resolveMagnet(magnet);
      const selectable = resolved.files
        .filter(file => VIDEO_EXTENSION.test(file.name) && file.size > 0 && safeRelativePath(file.path || file.name))
        .slice(0, 500);
      const selected = selectable.find(file => file.index === selectedFileIndex);
      const relative = safeRelativePath(selected?.path || selected?.name);
      if (!selected || !relative || !VIDEO_EXTENSION.test(selected.name) ||
          !Number.isSafeInteger(selected.size) || selected.size <= 0 || selected.size > this.maxFileBytes) {
        throw new DownloadControlPlaneError("The selected item is not a valid single video file.", 400, "invalid-file-selection");
      }
      const rightsClaims = verifyDownloadRightsGrant(rightsGrant, {
        ownerId,
        contentId: normalizedContentId,
        mediaKind,
        infoHash: resolved.hash,
        fileIndex: selectedFileIndex,
        secret: this.rightsSecret,
        allowedSourceIds: this.allowedSourceIds
      });
      if (!rightsClaims) {
        throw new DownloadControlPlaneError("A valid server-issued authorization for this exact title, source, torrent and file is required.", 403, "download-rights-not-authorized");
      }
      const reservationClient = await this.db.connect();
      try {
        await reservationClient.query("BEGIN");
        await reservationClient.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["vivid-download-storage"]);
        await reservationClient.query(
          "INSERT INTO vivid_download_rights_nonces (jti, expires_at) VALUES ($1, to_timestamp($2))",
          [rightsClaims.jti, rightsClaims.exp]
        );
        const reserved = await reservationClient.query(
          "SELECT COALESCE(SUM(GREATEST(file_size - downloaded_bytes,0)),0)::text AS bytes FROM vivid_download_jobs WHERE id <> $1 AND (state IN ('resolving','queued','downloading','verifying') OR (state='failed' AND gopeed_task_id IS NOT NULL))",
          [jobId]
        );
        const disk = await statfs(this.storageRoot, { bigint: true });
        const freeBytes = disk.bavail * disk.bsize;
        const reservedBytes = BigInt(reserved.rows[0]?.bytes || "0");
        const requiredBytes = reservedBytes + BigInt(selected.size) + BigInt(this.minFreeDiskBytes);
        if (freeBytes < requiredBytes) {
          throw new DownloadControlPlaneError("The download service does not have enough free storage for this file.", 507, "insufficient-storage");
        }
        await reservationClient.query(
          "UPDATE vivid_download_jobs SET info_hash=$2, file_name=$3, file_relative_path=$4, file_size=$5, updated_at=NOW() WHERE id=$1",
          [jobId, resolved.hash, selected.name, relative, selected.size]
        );
        await reservationClient.query("COMMIT");
      } catch (error) {
        await reservationClient.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        reservationClient.release();
      }
      await mkdir(createdRow.output_dir, { recursive: true, mode: 0o700 });
      const task = await this.gopeed.createSingleFileTask(resolved, selectedFileIndex, {
        outputDir: createdRow.output_dir
      });
      createdTaskId = task.id;
      const updated = await this.db.query(
        `UPDATE vivid_download_jobs SET info_hash=$2, gopeed_task_id=$3, file_name=$4,
          file_relative_path=$5, file_size=$6, state='queued', updated_at=NOW()
         WHERE id=$1 RETURNING *`,
        [jobId, resolved.hash, task.id, selected.name, relative, selected.size]
      );
      return this.#publicJob(updated.rows[0]);
    } catch (error) {
      let taskCleanupConfirmed = !createdTaskId;
      if (createdTaskId) {
        try {
          await this.#deleteGopeedTask(createdTaskId);
          taskCleanupConfirmed = true;
        } catch {
          taskCleanupConfirmed = false;
        }
      }
      await this.db.query(
        "UPDATE vivid_download_jobs SET state='failed', gopeed_task_id=$2, error_code=$3, error_message=$4, updated_at=NOW() WHERE id=$1",
        [jobId, taskCleanupConfirmed ? null : createdTaskId, error.code || "task-create-failed", String(error.message || "Unable to create download task.").slice(0, 240)]
      );
      if (taskCleanupConfirmed) await rm(createdRow.output_dir, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }

  async get(ownerId, jobId) {
    this.#requireOwner(ownerId);
    const result = await this.db.query("SELECT * FROM vivid_download_jobs WHERE id=$1 AND owner_id=$2", [jobId, ownerId]);
    if (!result.rows[0]) throw new DownloadControlPlaneError("Download task not found.", 404, "task-not-found");
    let row = await this.#refresh(result.rows[0]);
    if (row.state === "ready" && !(await this.#verifiedFile(row))) {
      const missing = await this.db.query(
        "UPDATE vivid_download_jobs SET state='failed', error_code='ready-file-missing', error_message='The completed file is no longer available on persistent storage.', updated_at=NOW() WHERE id=$1 RETURNING *",
        [row.id]
      );
      row = missing.rows[0];
    }
    return this.#publicJob(row);
  }

  async cancel(ownerId, jobId) {
    this.#requireOwner(ownerId);
    const result = await this.db.query("SELECT * FROM vivid_download_jobs WHERE id=$1 AND owner_id=$2", [jobId, ownerId]);
    const row = result.rows[0];
    if (!row) throw new DownloadControlPlaneError("Download task not found.", 404, "task-not-found");
    if (row.gopeed_task_id) await this.#deleteGopeedTask(row.gopeed_task_id);
    await rm(row.output_dir, { recursive: true, force: true }).catch(() => {});
    const updated = await this.db.query(
      "UPDATE vivid_download_jobs SET state='cancelled', delivery_token_hash=NULL, delivery_token_expires_at=NULL, updated_at=NOW() WHERE id=$1 RETURNING *",
      [jobId]
    );
    return this.#publicJob(updated.rows[0]);
  }

  async issueDeliveryToken(ownerId, jobId) {
    this.#requireOwner(ownerId);
    const result = await this.db.query("SELECT * FROM vivid_download_jobs WHERE id=$1 AND owner_id=$2 AND expires_at > NOW()", [jobId, ownerId]);
    const row = result.rows[0];
    if (!row) throw new DownloadControlPlaneError("Download task not found or expired.", 404, "task-not-found");
    const refreshed = await this.#refresh(row);
    if (refreshed.state !== "ready") {
      throw new DownloadControlPlaneError("The selected file is not ready yet.", 409, "download-not-ready");
    }
    if (!(await this.#verifiedFile(refreshed))) {
      await this.db.query(
        "UPDATE vivid_download_jobs SET state='failed', error_code='ready-file-missing', error_message='The completed file is no longer available on persistent storage.', updated_at=NOW() WHERE id=$1",
        [jobId]
      );
      throw new DownloadControlPlaneError("The completed file is no longer available.", 409, "download-file-missing");
    }
    const token = randomBytes(32).toString("base64url");
    await this.db.query(
      "UPDATE vivid_download_jobs SET delivery_token_hash=$2, delivery_token_expires_at=NOW() + INTERVAL '10 minutes', updated_at=NOW() WHERE id=$1",
      [jobId, hashToken(token)]
    );
    return { token, expiresIn: 600, url: "/v2/file/" + token };
  }

  async findDelivery(token) {
    if (typeof token !== "string" || token.length < 32 || token.length > 128) return null;
    const result = await this.db.query(
      "SELECT * FROM vivid_download_jobs WHERE delivery_token_hash=$1 AND delivery_token_expires_at > NOW() AND expires_at > NOW() AND state='ready'",
      [hashToken(token)]
    );
    const row = result.rows[0];
    if (!row) return null;
    const file = await this.#verifiedFile(row);
    return file ? { row, file } : null;
  }

  async cleanupExpiredJobs(limit = 50) {
    const result = await this.db.query(
      "SELECT * FROM vivid_download_jobs WHERE (expires_at <= NOW() OR (state='failed' AND gopeed_task_id IS NOT NULL)) AND state NOT IN ('expired','cancelled') ORDER BY expires_at ASC LIMIT $1",
      [Math.max(1, Math.min(200, Number(limit) || 50))]
    );
    let cleaned = 0;
    for (const row of result.rows) {
      if (row.gopeed_task_id) {
        try { await this.#deleteGopeedTask(row.gopeed_task_id); }
        catch { continue; }
      }
      await rm(row.output_dir, { recursive: true, force: true }).catch(() => {});
      await this.db.query(
        "UPDATE vivid_download_jobs SET state='expired', delivery_token_hash=NULL, delivery_token_expires_at=NULL, updated_at=NOW() WHERE id=$1",
        [row.id]
      );
      cleaned += 1;
    }
    return cleaned;
  }

  async reconcileActiveJobs() {
    const resolving = await this.db.query(
      "SELECT * FROM vivid_download_jobs WHERE state='resolving' AND gopeed_task_id IS NULL ORDER BY created_at ASC LIMIT 100"
    );
    if (resolving.rows.length) {
      let tasks = null;
      try { tasks = await this.gopeed.listTasks(); } catch {}
      for (const row of resolving.rows) {
        const recovered = tasks.find(task =>
          task?.meta?.opts?.path === row.output_dir &&
          Array.isArray(task?.meta?.opts?.selectFiles) &&
          task.meta.opts.selectFiles.length === 1 &&
          task.meta.opts.selectFiles[0] === row.selected_file_index &&
          task?.meta?.res?.files?.[row.selected_file_index]?.name === row.file_name &&
          Number(task?.meta?.res?.files?.[row.selected_file_index]?.size) === Number(row.file_size)
        );
        if (recovered?.id) {
          await this.db.query(
            "UPDATE vivid_download_jobs SET gopeed_task_id=$2, state=$3, updated_at=NOW() WHERE id=$1",
            [row.id, recovered.id, statusFor(recovered)]
          );
        } else if (tasks !== null && new Date(row.updated_at).getTime() < Date.now() - 120_000) {
          await this.db.query(
            "UPDATE vivid_download_jobs SET state='failed', error_code='task-create-interrupted', error_message='No matching Gopeed task was found during service recovery.', updated_at=NOW() WHERE id=$1",
            [row.id]
          );
          await rm(row.output_dir, { recursive: true, force: true }).catch(() => {});
        }
      }
    }
    const result = await this.db.query(
      "SELECT * FROM vivid_download_jobs WHERE state = ANY($1::text[]) ORDER BY created_at ASC LIMIT 200",
      [[...ACTIVE_STATES]]
    );
    const outcomes = [];
    for (const row of result.rows) {
      try {
        outcomes.push(await this.#refresh(row));
      } catch (error) {
        outcomes.push({ id: row.id, state: "error", error: String(error.message || error) });
      }
    }
    return outcomes;
  }

  async #refresh(row) {
    if (!row.gopeed_task_id || !ACTIVE_STATES.has(row.state)) return row;
    let task;
    try {
      task = await this.gopeed.getTask(row.gopeed_task_id);
    } catch (error) {
      if (error.status === 404 || error.code === "gopeed-task-not-found") {
        const failed = await this.db.query(
          "UPDATE vivid_download_jobs SET state='failed', error_code='gopeed-task-missing', error_message='Transfer task was not found after service recovery.', updated_at=NOW() WHERE id=$1 RETURNING *",
          [row.id]
        );
        await rm(row.output_dir, { recursive: true, force: true }).catch(() => {});
        return failed.rows[0];
      }
      throw error;
    }
    const mapped = statusFor(task);
    const downloaded = Math.max(0, Number(task?.progress?.downloaded) || 0);
    const speed = Math.max(0, Number(task?.progress?.speed) || 0);
    if (mapped === "failed") {
      try {
        await this.#deleteGopeedTask(row.gopeed_task_id);
        await rm(row.output_dir, { recursive: true, force: true }).catch(() => {});
      } catch {}
      const failed = await this.db.query(
        "UPDATE vivid_download_jobs SET state='failed', downloaded_bytes=$2, download_speed=0, error_code='gopeed-task-failed', error_message='Gopeed reported a transfer failure.', updated_at=NOW() WHERE id=$1 RETURNING *",
        [row.id, downloaded]
      );
      return failed.rows[0];
    }
    if (mapped === "verifying") {
      const file = await this.#verifiedFile(row);
      if (file) {
        const ready = await this.db.query(
          "UPDATE vivid_download_jobs SET state='ready', downloaded_bytes=$2, download_speed=0, error_code=NULL, error_message=NULL, expires_at=NOW() + ($3::int * INTERVAL '1 hour'), updated_at=NOW() WHERE id=$1 RETURNING *",
          [row.id, file.size, this.retentionHours]
        );
        return ready.rows[0];
      }
      const verifying = await this.db.query(
        "UPDATE vivid_download_jobs SET state='verifying', downloaded_bytes=$2, download_speed=0, error_code='file-verification-pending', error_message='Transfer completed; waiting for the selected file to pass storage verification.', updated_at=NOW() WHERE id=$1 RETURNING *",
        [row.id, downloaded]
      );
      return verifying.rows[0];
    }
    const updated = await this.db.query(
      "UPDATE vivid_download_jobs SET state=$2, downloaded_bytes=$3, download_speed=$4, updated_at=NOW() WHERE id=$1 RETURNING *",
      [row.id, mapped, downloaded, speed]
    );
    return updated.rows[0];
  }

  async #verifiedFile(row) {
    const relative = safeRelativePath(row.file_relative_path);
    if (!relative) return null;
    const root = await realpath(row.output_dir).catch(() => null);
    if (!root || !root.startsWith(this.storageRoot + path.sep)) return null;
    const candidate = path.resolve(root, relative);
    if (!candidate.startsWith(root + path.sep)) return null;
    const actual = await realpath(candidate).catch(() => null);
    if (!actual || !actual.startsWith(root + path.sep)) return null;
    const info = await stat(actual).catch(() => null);
    if (!info?.isFile() || info.size !== Number(row.file_size)) return null;
    return { path: actual, size: info.size };
  }

  async #deleteGopeedTask(taskId) {
    try {
      await this.gopeed.deleteTask(taskId);
    } catch (error) {
      if (error?.status !== 404 && error?.code !== "gopeed-task-not-found") throw error;
    }
  }

  #publicJob(row) {
    return {
      id: row.id,
      state: row.state,
      mediaKind: row.media_kind,
      fileName: row.file_name,
      fileSize: Number(row.file_size),
      downloadedBytes: Number(row.downloaded_bytes),
      downloadSpeed: Number(row.download_speed),
      errorCode: row.error_code || null,
      errorMessage: row.error_message || null,
      createdAt: row.created_at,
      expiresAt: row.expires_at
    };
  }

  #requireOwner(ownerId) {
    if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 160) {
      throw new DownloadControlPlaneError("A verified Vivid account is required.", 401, "unauthorized");
    }
  }
}
