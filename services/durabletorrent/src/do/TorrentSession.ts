import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env";
import {
  bytesEqual,
  clamp,
  exactArrayBuffer,
  parsePositiveInt,
  toHex,
  toUint8Array,
} from "../lib/bytes";
import { sha1Bytes } from "../lib/hash";
import { FAKE_LISTEN_PORT, FREE_LIMITS, LIMITS } from "../lib/limits";
import {
  parseTorrent,
  pieceLengthAt,
  type TorrentFile,
  type TorrentMeta,
} from "../bittorrent/torrent";
import {
  resolveSelection,
  type SelectionInput,
  type SelectionRange,
} from "../bittorrent/selection";
import { BitField } from "../bittorrent/bitfield";
import { PieceQueue } from "../bittorrent/piece-queue";
import {
  runPeerDownload,
  type ClaimedPiece,
  type CommitResult,
  type PeerDownloadHooks,
  type PeerDownloadStats,
} from "../bittorrent/peer-download";
import { announceTracker } from "../bittorrent/tracker";
import { normalizeTrackerUrls } from "../bittorrent/tracker-url";
import { mimeForPath } from "../lib/mime";
import { makePeerId } from "../lib/peer-id";
import {
  ensureSchema,
  getTask,
  queryAll,
  queryOne,
  type PeerRow,
  type PieceRow,
  type SqlRowValue,
  type TaskRow,
  type TaskStatus,
  type TrackerRow,
} from "./schema";

const MIN_WAVE_BYTES = 8 * 1024 * 1024;
const MAX_WAVE_BYTES = 256 * 1024 * 1024;
const METADATA_CACHE_TTL_MS = 15 * 60_000;

interface InitRequest {
  id: string;
  torrentKey: string;
  selection?: SelectionInput;
  autostart?: boolean;
  extraTrackers?: string[] | string;
  freeOnly?: boolean;
  retainHours?: number;
}

interface StoredSelection {
  input: SelectionInput;
  ranges: SelectionRange[];
  wantedBytes: number;
  outputBytes: number;
}

interface WaveState {
  bits: BitField;
  verifiedBytes: number;
  verifiedPieces: number;
  verifiedThisWave: number;
  bytesThisWave: number;
  peerCount: number;
  note: string | null;
}

/**
 * One Durable Object == one torrent session. The object owns:
 *  - the SQLite state machine and piece bitfield,
 *  - the alarm-driven download waves (at most 6 outbound TCP peers),
 *  - SQLite persistence of verified pieces,
 *  - direct range delivery from verified SQLite piece BLOBs.
 *
 * It never accepts inbound connections and never unchokes a peer, so it cannot
 * seed. `uploaded` is always reported as 0 to trackers.
 */
export class TorrentSession extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private busy = false;
  private stopRequested = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ensureSchema(this.sql);
  }

  override async fetch(request: Request): Promise<Response> {
    try {
      // Count every DO request for the cost estimate. Until /init has created
      // the singleton task row this is a no-op.
      this.sql.exec(
        "UPDATE task SET do_requests=do_requests+1 WHERE id=(SELECT id FROM task LIMIT 1)",
      );

      const url = new URL(request.url);
      const route = `${request.method.toUpperCase()} ${url.pathname}`;

      switch (route) {
        case "POST /self-test":
          return await this.selfTest();
        case "POST /metadata":
          return await this.handleMetadata(request);
        case "GET /metadata":
          return this.handleGetMetadata();
        case "GET /piece":
          return this.handlePiece(url);
        case "POST /init":
          return await this.handleInit(request);
        case "GET /status":
          return this.handleStatus(url);
        case "POST /start":
          return await this.handleStart();
        case "POST /pause":
          return await this.handlePause();
        case "POST /tick":
          return await this.handleTick();
        case "POST /trackers":
          return await this.handleTrackers(request);
        case "POST /cleanup":
          return await this.handleCleanup();
        case "POST /expire":
          return await this.handleExpire();
        case "DELETE /":
          return await this.handleDelete();
        default:
          return json({ error: `unknown route: ${route}` }, 404);
      }
    } catch (error) {
      console.error("torrent session request failed", error);
      return json({ error: messageOf(error) }, 400);
    }
  }

  override async alarm(): Promise<void> {
    if (this.busy) {
      await this.schedule(Date.now() + 1000);
      return;
    }

    this.busy = true;
    this.stopRequested = false;
    const started = Date.now();
    let ran = false;
    try {
      const task = getTask(this.sql);
      if (!task) {
        await this.cleanupOrRescheduleMetadataCache();
        return;
      }
      if (task.status === "completed") {
        ran = true;
        if (task.staging_cleaned === 0) await this.cleanupStaging(task);
        if (task.output_key && task.expires_at && Date.now() >= task.expires_at) {
          await this.expireOutput(task);
        }
        return;
      }
      if (task.status === "paused" || task.status === "failed") return;
      if (task.status === "queued") return;
      ran = true;
      if (task.status === "finalizing") await this.runFinalize(task);
      else await this.runDownloadWave();
    } catch (error) {
      await this.handleWaveError(error);
    } finally {
      this.busy = false;
      if (ran) {
        this.sql.exec(
          "UPDATE task SET alarm_count=alarm_count+1, wave_duration_ms=wave_duration_ms+? WHERE id=(SELECT id FROM task LIMIT 1)",
          Math.max(0, Date.now() - started),
        );
      }
      await this.ensureAlarm();
    }
  }

  // ---------------------------------------------------------------------------
  // HTTP surface (called only by the Worker through a DO stub)
  // ---------------------------------------------------------------------------

  private async selfTest(): Promise<Response> {
    const index = 2_147_483_647;
    const expected = new Uint8Array([0x56, 0x49, 0x56, 0x49, 0x44]);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        "INSERT OR REPLACE INTO piece (idx, hash, length, state, attempts, payload) VALUES (?, ?, ?, 'verified', 0, ?)",
        index,
        exactArrayBuffer(new Uint8Array(20)),
        expected.length,
        exactArrayBuffer(expected),
      );
    });
    let actual = new Uint8Array();
    let cleanedUp = false;
    try {
      const response = this.handlePiece(new URL(`https://do.internal/piece?index=${index}`));
      if (!response.ok) throw new Error("SQLite piece delivery route rejected its test row");
      actual = new Uint8Array(await response.arrayBuffer());
    } finally {
      this.ctx.storage.transactionSync(() => {
        this.sql.exec("DELETE FROM piece WHERE idx = ?", index);
      });
      cleanedUp = true;
    }
    const passed = actual.length === expected.length &&
      actual.every((byte, offset) => byte === expected[offset]);
    return json({
      ok: passed && cleanedUp,
      test: "sqlite-piece-write-read-delivery-delete",
      bytesWritten: expected.length,
      bytesRead: actual.length,
      cleanedUp,
      note: "This validates the SQLite piece BLOB and internal delivery route, not peer discovery or a real torrent transfer.",
    }, passed && cleanedUp ? 200 : 500);
  }

  private async handleMetadata(request: Request): Promise<Response> {
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length === 0 || bytes.length > LIMITS.maxTorrentBytes) {
      return json({ error: "torrent metadata is empty or exceeds the configured size limit" }, 413);
    }
    const parsed = await parseTorrent(bytes);
    const existing = queryOne<{ blob_value: ArrayBuffer | null } & Record<string, SqlRowValue>>(
      this.sql, "SELECT blob_value FROM meta WHERE key = ?", "torrent",
    );
    if (getTask(this.sql)) return json({ error: "torrent session already exists" }, 409);
    if (existing?.blob_value) {
      const current = await parseTorrent(toUint8Array(existing.blob_value));
      if (current.infoHashHex !== parsed.infoHashHex) return json({ error: "metadata slot already contains another torrent" }, 409);
    }
    this.sql.exec(
      "INSERT INTO meta (key, value, blob_value) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, blob_value=excluded.blob_value",
      "torrent",
      String(Date.now() + METADATA_CACHE_TTL_MS),
      exactArrayBuffer(bytes),
    );
    await this.schedule(Date.now() + METADATA_CACHE_TTL_MS);
    return json({ stored: true, infoHash: parsed.infoHashHex, bytes: bytes.length });
  }

  private handleGetMetadata(): Response {
    const row = queryOne<{ value: string; blob_value: ArrayBuffer | null } & Record<string, SqlRowValue>>(
      this.sql, "SELECT value, blob_value FROM meta WHERE key = ?", "torrent",
    );
    if (!row?.blob_value) return json({ error: "torrent metadata is not cached" }, 404);
    // An inspect-only metadata cache must not reserve SQLite storage forever.
    // Once a task exists, the normal task retention policy owns its metadata.
    if (!getTask(this.sql) && Number(row.value) <= Date.now()) {
      this.sql.exec("DELETE FROM meta WHERE key = ?", "torrent");
      return json({ error: "torrent metadata cache expired" }, 404);
    }
    return new Response(row.blob_value, {
      headers: {
        "content-type": "application/x-bittorrent",
        "cache-control": "no-store",
      },
    });
  }

  private handlePiece(url: URL): Response {
    const index = Number(url.searchParams.get("index"));
    if (!Number.isSafeInteger(index) || index < 0) return json({ error: "invalid piece index" }, 400);
    const row = queryOne<{ payload: ArrayBuffer | null; state: string } & Record<string, SqlRowValue>>(
      this.sql, "SELECT payload, state FROM piece WHERE idx = ?", index,
    );
    if (!row || row.state !== "verified" || !row.payload) return json({ error: "verified piece is not available", index }, 404);
    return new Response(row.payload, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store" } });
  }

  private async handleInit(request: Request): Promise<Response> {
    const body = (await request.json()) as InitRequest;
    const id = String(body.id ?? "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(id)) throw new Error("invalid info hash");
    if (body.torrentKey !== `sqlite:${id}`) {
      throw new Error("torrent metadata key does not match the advertised info hash");
    }

    const existing = getTask(this.sql);
    if (existing) return json(this.statusJson(existing));

    const metadataRow = queryOne<{ blob_value: ArrayBuffer | null } & Record<string, SqlRowValue>>(
      this.sql,
      "SELECT blob_value FROM meta WHERE key = ?",
      "torrent",
    );
    if (!metadataRow?.blob_value) throw new Error("torrent metadata is missing from SQLite; upload metadata before init");
    const raw = toUint8Array(metadataRow.blob_value);
    const meta = await parseTorrent(raw);
    if (meta.infoHashHex !== id) throw new Error("info hash does not match the .torrent");

    const selection = body.selection ?? {};
    const resolved = resolveSelection(meta, selection);
    let pieceStorageBytes = 0;
    for (let index = 0; index < meta.pieceCount; index++) {
      if (resolved.wantedPieces.get(index)) pieceStorageBytes += pieceLengthAt(meta, index);
    }
    if (pieceStorageBytes + raw.byteLength > FREE_LIMITS.maxSessionStorageBytes) {
      throw new Error(`selected pieces require ${pieceStorageBytes + raw.byteLength} SQLite bytes, above the per-session safety ceiling of ${FREE_LIMITS.maxSessionStorageBytes}`);
    }
    const freeOnly = body.freeOnly !== false;
    const retainHours = clamp(Math.floor(Number(body.retainHours) || 720), 1, 720);
    const wantedPieces = resolved.wantedPieces.count();
    if (freeOnly) {
      if (meta.pieceCount > FREE_LIMITS.maxTotalPieces) {
        throw new Error(
          `free-only mode allows at most ${FREE_LIMITS.maxTotalPieces} total pieces, this torrent has ${meta.pieceCount}`,
        );
      }
      if (wantedPieces > FREE_LIMITS.maxWantedPieces) {
        throw new Error(
          `free-only mode allows at most ${FREE_LIMITS.maxWantedPieces} selected pieces, this selection needs ${wantedPieces}`,
        );
      }
      if (meta.pieceLength > FREE_LIMITS.maxPieceLength) {
        throw new Error(
          `free-only mode allows piece lengths up to ${FREE_LIMITS.maxPieceLength} bytes, this torrent uses ${meta.pieceLength}`,
        );
      }
    }

    const reservationBytes = pieceStorageBytes + raw.byteLength;
    const quota = this.env.STORAGE_QUOTA.getByName("account");
    const reservation = await quota.fetch("https://quota.internal/reserve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, bytes: reservationBytes }),
    });
    if (!reservation.ok) {
      const detail = await reservation.text();
      throw new Error(`SQLite account quota rejected this download: ${detail}`);
    }

    const peerId = makePeerId();
    const outputKey = `sqlite:${id}`;
    const manifestKey = null;
    const allTrackers = normalizeTrackerUrls([
      ...meta.trackers,
      ...normalizeTrackerUrls(body.extraTrackers),
    ]);
    const now = Date.now();
    const status: TaskStatus = body.autostart === false ? "queued" : "downloading";
    const verifiedBitmap = new Uint8Array(Math.ceil(meta.pieceCount / 8));
    const selectionJson = JSON.stringify({
      input: selection,
      ranges: resolved.ranges,
      wantedBytes: resolved.wantedBytes,
      outputBytes: resolved.outputBytes,
    } satisfies StoredSelection);

    try {
      this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `INSERT INTO task (
          id, info_hash, name, status, free_only, retain_hours, expires_at, torrent_key, output_key, manifest_key,
          piece_length, piece_count, total_length, wanted_pieces, wanted_bytes, output_bytes,
          verified_pieces, verified_bytes, downloaded_bytes, wanted_bitmap, verified_bitmap,
          selection_json, files_json, trackers_json, peer_id,
          multipart_upload_id, multipart_parts_json, finalize_cursor, finalize_part,
          announcements, wave_count, consecutive_failures, last_error,
          created_at, updated_at, started_at, completed_at,
          torrent_bytes, do_requests, alarm_count, wave_duration_ms,
          r2_put_ops, r2_get_ops, tracker_requests, peer_connections, staging_cleaned
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id,
        exactArrayBuffer(meta.infoHash),
        meta.name,
        status,
        freeOnly ? 1 : 0,
        retainHours,
        null,
        body.torrentKey,
        outputKey,
        manifestKey,
        meta.pieceLength,
        meta.pieceCount,
        meta.totalLength,
        wantedPieces,
        resolved.wantedBytes,
        resolved.outputBytes,
        0,
        0,
        0,
        exactArrayBuffer(resolved.wantedPieces.toBytes()),
        exactArrayBuffer(verifiedBitmap),
        selectionJson,
        JSON.stringify(meta.files),
        JSON.stringify(allTrackers),
        exactArrayBuffer(peerId),
        null,
        null,
        0,
        1,
        0,
        0,
        0,
        null,
        now,
        now,
        status === "downloading" ? now : null,
        null,
        raw.length,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
      );

      this.insertPieces(meta, resolved.wantedPieces);
      allTrackers.forEach((url, tier) => {
        this.sql.exec("INSERT OR IGNORE INTO tracker (url, tier) VALUES (?, ?)", url, tier);
      });
      });
    } catch (error) {
      await quota.fetch("https://quota.internal/release", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });
      throw error;
    }

    if (status === "downloading") await this.schedule(now + 100);
    return json(this.statusJson(getTask(this.sql)!));
  }

  private handleStatus(url: URL): Response {
    const task = getTask(this.sql);
    if (!task) return json({ error: "torrent session not found" }, 404);
    if (
      task.status === "completed" &&
      (task.staging_cleaned === 0 || (task.output_key && task.expires_at))
    ) {
      // Old tasks may still have staging objects or a pending expiry. Opening
      // the task schedules the one-shot work if no alarm is already pending.
      void this.ctx.storage
        .getAlarm()
        .then((alarm) => {
          if (alarm !== null) return undefined;
          if (task.staging_cleaned === 0) return this.schedule(Date.now() + 60_000);
          if (task.expires_at) return this.schedule(Math.max(Date.now() + 100, task.expires_at));
          return undefined;
        })
        .catch(() => undefined);
    }
    return json(this.statusJson(task, url.searchParams.get("bits") === "1"));
  }

  private async handleStart(): Promise<Response> {
    const task = getTask(this.sql);
    if (!task) return json({ error: "torrent session not found" }, 404);
    if (task.status === "completed") return json(this.statusJson(task));

    const now = Date.now();
    this.stopRequested = false;
    this.sql.exec(
      "UPDATE task SET status='downloading', consecutive_failures=0, last_error=NULL, started_at=COALESCE(started_at, ?), updated_at=? WHERE id=?",
      now,
      now,
      task.id,
    );
    await this.schedule(now + 100);
    return json(this.statusJson(getTask(this.sql)!));
  }

  private async handlePause(): Promise<Response> {
    const task = getTask(this.sql);
    if (!task) return json({ error: "torrent session not found" }, 404);

    this.stopRequested = true;
    const now = Date.now();
    this.sql.exec("UPDATE task SET status='paused', updated_at=? WHERE id=?", now, task.id);
    await this.ctx.storage.deleteAlarm();
    return json(this.statusJson(getTask(this.sql)!));
  }

  private async handleTrackers(request: Request): Promise<Response> {
    const task = getTask(this.sql);
    if (!task) return json({ error: "torrent session not found" }, 404);

    const body = (await request.json()) as { urls?: string[] | string };
    const urls = normalizeTrackerUrls(body.urls);
    if (urls.length === 0) {
      return json({ error: "provide at least one http(s) tracker URL" }, 400);
    }

    for (const url of urls) {
      this.sql.exec(
        `INSERT INTO tracker (url, tier, next_announce) VALUES (?, 1000, 0)
         ON CONFLICT(url) DO UPDATE SET next_announce=0`,
        url,
      );
    }

    if (task.status === "downloading") await this.schedule(Date.now() + 100);
    return json(this.statusJson(getTask(this.sql)!));
  }

  private async handleCleanup(): Promise<Response> {
    const task = getTask(this.sql);
    if (!task) return json({ error: "torrent session not found" }, 404);
    if (task.status !== "completed") {
      return json({ error: "only a completed transfer can clean staging" }, 409);
    }

    if (task.staging_cleaned === 0) await this.cleanupStaging(task);
    return json(this.statusJson(getTask(this.sql)!));
  }

  private async handleExpire(): Promise<Response> {
    const task = getTask(this.sql);
    if (!task) return json({ error: "torrent session not found" }, 404);
    if (task.status !== "completed" || !task.output_key) {
      return json({ error: "there is no completed output to expire" }, 409);
    }

    await this.expireOutput(task);
    return json(this.statusJson(getTask(this.sql)!));
  }

  private async handleTick(): Promise<Response> {
    if (this.busy) return json({ error: "session is busy" }, 409);
    await this.alarm();
    const task = getTask(this.sql);
    return task ? json(this.statusJson(task)) : json({ error: "torrent session not found" }, 404);
  }

  private async handleDelete(): Promise<Response> {
    if (this.busy) return json({ error: "session is busy" }, 409);
    const task = getTask(this.sql);
    await this.ctx.storage.deleteAlarm().catch(() => undefined);
    await this.ctx.storage.deleteAll();
    ensureSchema(this.sql);
    if (task) {
      await this.env.STORAGE_QUOTA.getByName("account").fetch("https://quota.internal/release", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: task.id }),
      });
    }
    return json({ deleted: true, storage: "sqlite" });
  }

  // ---------------------------------------------------------------------------
  // Download wave
  // ---------------------------------------------------------------------------

  private async runDownloadWave(): Promise<void> {
    const task = getTask(this.sql);
    if (!task || task.status !== "downloading") return;

    this.sql.exec("UPDATE piece SET state='missing', peer=NULL WHERE state='inflight'");

    const progress = this.rebuildProgress(task);
    const verifiedBits = progress.bits;
    let verifiedBytes = progress.verifiedBytes;
    let verifiedPieces = progress.verifiedPieces;

    if (verifiedPieces >= task.wanted_pieces) {
      await this.markFinalizing(task);
      return;
    }

    const missingRows = queryAll<{ idx: number } & Record<string, SqlRowValue>>(
      this.sql,
      "SELECT idx FROM piece WHERE state != 'verified' AND attempts < ? ORDER BY idx",
      LIMITS.maxPieceAttempts,
    );
    if (missingRows.length === 0) {
      const now = Date.now();
      this.sql.exec(
        "UPDATE task SET last_error=?, consecutive_failures=consecutive_failures+1, updated_at=? WHERE id=?",
        "all remaining pieces exceeded the per-piece attempt limit",
        now,
        task.id,
      );
      await this.schedule(now + 15 * 60_000);
      return;
    }

    const waveDeadline = Date.now() + LIMITS.maxWaveMs;
    await this.announceIfNeeded(task, waveDeadline, verifiedBytes);

    const peerRows = queryAll<PeerRow>(
      this.sql,
      "SELECT * FROM peer WHERE banned_until IS NULL OR banned_until < ? ORDER BY COALESCE(last_seen, 0) DESC LIMIT 100",
      Date.now(),
    );
    const freeOnly = task.free_only === 1;
    const peerLimit = freeOnly ? Math.min(this.maxPeers, FREE_LIMITS.maxPeers) : this.maxPeers;
    const selected = this.selectPeers(peerRows, peerLimit);
    if (selected.length > 0) {
      this.sql.exec(
        "UPDATE task SET peer_connections=peer_connections+? WHERE id=?",
        selected.length,
        task.id,
      );
    }

    if (selected.length === 0) {
      const trackerCount =
        queryOne<{ n: number } & Record<string, SqlRowValue>>(
          this.sql,
          "SELECT COUNT(*) AS n FROM tracker",
        )?.n ?? 0;
      await this.finishWave(task, {
        bits: verifiedBits,
        verifiedBytes,
        verifiedPieces,
        verifiedThisWave: 0,
        bytesThisWave: 0,
        peerCount: 0,
        note:
          trackerCount === 0
            ? "torrent has no HTTP/HTTPS trackers"
            : "no usable peers announced yet",
      });
      return;
    }

    const ordered = this.isStreamableTask(task);
    const queue = new PieceQueue(
      missingRows.map((row) => row.idx),
      !ordered,
    );
    const claimed = new Set<number>();
    let bytesThisWave = 0;
    let verifiedThisWave = 0;
    const maxWaveBytes = freeOnly
      ? Math.min(this.maxWaveBytes, FREE_LIMITS.maxWaveBytes)
      : this.maxWaveBytes;

    const hooks: PeerDownloadHooks = {
      claim: (has): ClaimedPiece | null => {
        for (let attempt = 0; attempt < 64; attempt++) {
          const index = queue.take(has);
          if (index === null) return null;
          if (claimed.has(index) || verifiedBits.get(index)) continue;
          claimed.add(index);
          return {
            index,
            length: Math.min(task.piece_length, task.total_length - index * task.piece_length),
          };
        }
        return null;
      },

      release: (index: number): void => {
        claimed.delete(index);
        queue.release(index);
      },

      commit: async (index: number, data: Uint8Array, peer: string): Promise<CommitResult> => {
        const row = queryOne<{ hash: ArrayBuffer; attempts: number } & Record<string, SqlRowValue>>(
          this.sql,
          "SELECT hash, attempts FROM piece WHERE idx = ?",
          index,
        );
        if (!row) return "storage-error";

        const expected = toUint8Array(row.hash);
        const actual = await sha1Bytes(data);
        if (!bytesEqual(expected, actual)) {
          const attempts = row.attempts + 1;
          this.sql.exec(
            "UPDATE piece SET state='missing', attempts=?, peer=?, verified_at=NULL WHERE idx=?",
            attempts,
            peer,
            index,
          );
          claimed.delete(index);
          if (attempts < LIMITS.maxPieceAttempts) queue.release(index);
          return "hash-mismatch";
        }

        const now = Date.now();
        try {
          this.ctx.storage.transactionSync(() => {
            this.sql.exec(
              "UPDATE piece SET payload=?, state='verified', verified_at=?, peer=? WHERE idx=?",
              exactArrayBuffer(data),
              now,
              peer,
              index,
            );
          });
        } catch (error) {
          console.warn("SQLite piece write failed", task.id, index, messageOf(error));
          this.sql.exec("UPDATE piece SET state='missing', peer=NULL WHERE idx=?", index);
          claimed.delete(index);
          queue.release(index);
          return "storage-error";
        }
        verifiedBits.set(index);
        verifiedBytes += data.length;
        verifiedPieces++;
        verifiedThisWave++;
        bytesThisWave += data.length;
        claimed.delete(index);

        if (verifiedThisWave % 8 === 0) {
          this.flushProgress(task, verifiedBits, verifiedBytes, verifiedPieces, now);
        }
        return "ok";
      },

      expired: (): boolean =>
        this.stopRequested || Date.now() >= waveDeadline || bytesThisWave >= maxWaveBytes,

      badPeer: (peer: string, reason: string): void => {
        this.sql.exec(
          "UPDATE peer SET state='banned', banned_until=?, fail_count=fail_count+1, last_error=? WHERE addr=?",
          Date.now() + LIMITS.peerBanMs,
          reason,
          peer,
        );
      },

      log: (message: string): void => {
        console.log(`[torrent ${task.id}] ${message}`);
      },
    };

    const infoHash = toUint8Array(task.info_hash);
    const peerId = toUint8Array(task.peer_id);
    const results: PeerDownloadStats[] = await Promise.all(
      selected.map((peer) =>
        runPeerDownload({
          host: peer.host,
          port: peer.port,
          infoHash,
          peerId,
          pieceCount: task.piece_count,
          deadline: waveDeadline,
          hooks,
        }),
      ),
    );
    for (const result of results) this.recordPeerResult(result);

    // A peer that was killed mid-piece leaves durable 'inflight' rows behind.
    this.sql.exec("UPDATE piece SET state='missing', peer=NULL WHERE state='inflight'");

    const peerErrors = results
      .filter((result) => result.error)
      .slice(0, 3)
      .map((result) => `${result.peer}: ${result.error}`);
    await this.finishWave(task, {
      bits: verifiedBits,
      verifiedBytes,
      verifiedPieces,
      verifiedThisWave,
      bytesThisWave,
      peerCount: selected.length,
      note: verifiedThisWave > 0
        ? null
        : peerErrors.length
          ? `No verified pieces received; peer failures: ${peerErrors.join("; ")}`
          : selected.length
            ? "Peers responded but delivered no verified pieces"
            : "No usable peers announced by the configured HTTP(S) trackers",
    });
  }

  private async finishWave(task: TaskRow, state: WaveState): Promise<void> {
    const fresh = getTask(this.sql);
    if (!fresh) return;

    const now = Date.now();
    const failures = state.verifiedThisWave > 0 ? 0 : fresh.consecutive_failures + 1;
    this.flushProgress(fresh, state.bits, state.verifiedBytes, state.verifiedPieces, now);
    this.sql.exec(
      "UPDATE task SET wave_count=wave_count+1, consecutive_failures=?, last_error=?, updated_at=? WHERE id=?",
      failures,
      state.note,
      now,
      fresh.id,
    );

    if (fresh.status === "paused" || fresh.status === "completed" || fresh.status === "failed")
      return;

    if (state.verifiedPieces >= fresh.wanted_pieces) {
      await this.markFinalizing(fresh);
      return;
    }

    if (this.stopRequested) return;

    const delay = state.verifiedThisWave > 0 ? 1000 : backoffMs(failures);
    this.sql.exec(
      "UPDATE task SET status='downloading', updated_at=? WHERE id=? AND status='downloading'",
      now,
      fresh.id,
    );
    await this.schedule(now + delay);
  }

  private async markFinalizing(task: TaskRow): Promise<void> {
    const now = Date.now();
    this.sql.exec(
      "UPDATE task SET status='finalizing', last_error=NULL, updated_at=? WHERE id=? AND status='downloading'",
      now,
      task.id,
    );
    await this.schedule(now + 100);
  }

  // ---------------------------------------------------------------------------
  // Tracker / peer bookkeeping
  // ---------------------------------------------------------------------------

  private async announceIfNeeded(
    task: TaskRow,
    deadline: number,
    verifiedBytes: number,
  ): Promise<void> {
    const now = Date.now();
    const due = queryAll<TrackerRow>(
      this.sql,
      "SELECT * FROM tracker WHERE next_announce IS NULL OR next_announce <= ? ORDER BY tier ASC, url ASC LIMIT 8",
      now,
    );
    if (due.length === 0) return;

    let announced = 0;
    let foundPeers = 0;
    for (const tracker of due) {
      if (Date.now() > deadline - 30_000) break;
      const event: "started" | undefined =
        task.announcements === 0 && announced === 0 ? "started" : undefined;
      this.sql.exec("UPDATE task SET tracker_requests=tracker_requests+1 WHERE id=?", task.id);
      try {
        const response = await announceTracker({
          trackerUrl: tracker.url,
          infoHash: toUint8Array(task.info_hash),
          peerId: toUint8Array(task.peer_id),
          port: FAKE_LISTEN_PORT,
          uploaded: 0,
          downloaded: verifiedBytes,
          left: Math.max(0, task.wanted_bytes - verifiedBytes),
          event,
          numwant: 50,
          key: task.id.slice(0, 8),
          timeoutMs: 8000,
        });

        // Do not wait a full 30-minute tracker interval if the swarm is empty.
        const effectiveInterval =
          response.peers.length === 0
            ? Math.min(response.interval * 1000, 5 * 60_000)
            : response.interval * 1000;
        const next = Date.now() + effectiveInterval;
        this.sql.exec(
          "UPDATE tracker SET last_announce=?, next_announce=?, fails=0, last_error=NULL WHERE url=?",
          Date.now(),
          next,
          tracker.url,
        );
        this.addPeers(response.peers);
        announced++;
        foundPeers += response.peers.length;
        if (response.warning) console.warn("tracker warning", tracker.url, response.warning);
        if (foundPeers >= 30) break;
      } catch (error) {
        const fails = tracker.fails + 1;
        const next = Date.now() + Math.min(30 * 60_000, 60_000 * 2 ** Math.min(fails, 5));
        this.sql.exec(
          "UPDATE tracker SET fails=?, next_announce=?, last_error=? WHERE url=?",
          fails,
          next,
          messageOf(error),
          tracker.url,
        );
      }
    }

    if (announced > 0) {
      this.sql.exec("UPDATE task SET announcements=announcements+? WHERE id=?", announced, task.id);
    }
  }

  private addPeers(peers: Array<{ host: string; port: number }>): void {
    if (peers.length === 0) return;
    const now = Date.now();
    for (const peer of peers) {
      const addr = `${peer.host}:${peer.port}`;
      this.sql.exec(
        `INSERT INTO peer (addr, host, port, state, last_seen)
         VALUES (?, ?, ?, 'known', ?)
         ON CONFLICT(addr) DO UPDATE SET
           host=excluded.host,
           port=excluded.port,
           last_seen=excluded.last_seen,
           state=CASE WHEN state='banned' THEN state ELSE 'known' END`,
        addr,
        peer.host,
        peer.port,
        now,
      );
    }

    const count =
      queryOne<{ n: number } & Record<string, SqlRowValue>>(
        this.sql,
        "SELECT COUNT(*) AS n FROM peer",
      )?.n ?? 0;
    const excess = count - LIMITS.maxPeersInTable;
    if (excess > 0) {
      this.sql.exec(
        "DELETE FROM peer WHERE addr IN (SELECT addr FROM peer ORDER BY COALESCE(last_seen, 0) ASC LIMIT ?)",
        excess,
      );
    }
  }

  private isStreamableTask(task: TaskRow): boolean {
    const selection = safeJson<StoredSelection>(task.selection_json);
    if (!selection || selection.ranges.length !== 1) return false;
    const range = selection.ranges[0];
    const files = safeJsonArray<TorrentFile>(task.files_json);
    const selected = files.filter(
      (file) =>
        !file.padding &&
        Math.max(file.offset, range.start) <
          Math.min(file.offset + file.length, range.start + range.length),
    );
    if (selected.length !== 1) return false;
    const file = selected[0];
    return (
      range.start === file.offset && range.length === file.length && Boolean(mimeForPath(file.path))
    );
  }

  private selectPeers(rows: PeerRow[], limit: number): PeerRow[] {
    const now = Date.now();
    const eligible = rows.filter((peer) => !peer.banned_until || peer.banned_until < now);
    shuffle(eligible);
    eligible.sort((a, b) => {
      return (
        a.fail_count - b.fail_count ||
        b.success_count - a.success_count ||
        (b.last_seen ?? 0) - (a.last_seen ?? 0)
      );
    });
    return eligible.slice(0, limit);
  }

  private recordPeerResult(stats: PeerDownloadStats): void {
    const now = Date.now();
    const handshakeSucceeded = stats.connected;
    const failure = !handshakeSucceeded && Boolean(stats.error);
    const mode = handshakeSucceeded ? 1 : failure ? 2 : 0;

    this.sql.exec(
      `UPDATE peer SET
         state='idle',
         downloaded=downloaded+?,
         last_seen=?,
         success_count=success_count+?,
         fail_count=CASE WHEN ?=1 THEN 0 WHEN ?=2 THEN fail_count+1 ELSE fail_count END,
         last_error=?,
         banned_until=CASE WHEN ?=2 AND fail_count+1 >= 3 THEN ? ELSE banned_until END
       WHERE addr=?`,
      stats.downloaded,
      now,
      handshakeSucceeded ? 1 : 0,
      mode,
      mode,
      stats.error ?? null,
      mode,
      now + LIMITS.peerBanMs,
      stats.peer,
    );
  }

  // ---------------------------------------------------------------------------
  // SQLite completion
  // ---------------------------------------------------------------------------

  private async runFinalize(task: TaskRow): Promise<void> {
    const aggregate = queryOne<{ n: number } & Record<string, SqlRowValue>>(
      this.sql,
      "SELECT COUNT(*) AS n FROM piece WHERE state='verified' AND payload IS NOT NULL",
    );
    if ((aggregate?.n ?? 0) < task.wanted_pieces) {
      this.sql.exec(
        "UPDATE task SET status='downloading', last_error=?, updated_at=? WHERE id=?",
        "completion requested before every selected piece was durably stored in SQLite",
        Date.now(),
        task.id,
      );
      await this.schedule(Date.now() + 100);
      return;
    }
    const now = Date.now();
    const retainHours = Math.max(1, Math.min(720, task.retain_hours || 24));
    this.sql.exec(
      "UPDATE task SET status='completed', output_key=?, manifest_key=NULL, completed_at=?, expires_at=?, multipart_upload_id=NULL, multipart_parts_json=NULL, finalize_cursor=output_bytes, last_error=NULL, staging_cleaned=1, updated_at=? WHERE id=?",
      `sqlite:${task.id}`,
      now,
      now + retainHours * 3_600_000,
      now,
      task.id,
    );
    console.log(JSON.stringify({ event: "torrent_completed_sqlite", id: task.id, bytes: task.wanted_bytes }));
  }

  private insertPieces(meta: TorrentMeta, wanted: BitField): void {
    const indices: number[] = [];
    for (let index = 0; index < meta.pieceCount; index++) {
      if (wanted.get(index)) indices.push(index);
    }

    // workerd's SQLite build has a low bound on bound variables; 30 rows x 3
    // placeholders stays under it and remains fast enough for the 50k-piece cap.
    const batchSize = 30;
    for (let start = 0; start < indices.length; start += batchSize) {
      const batch = indices.slice(start, start + batchSize);
      const placeholders = batch.map(() => "(?, ?, ?, 'missing', 0)").join(", ");
      const bindings: unknown[] = [];
      for (const index of batch) {
        bindings.push(
          index,
          exactArrayBuffer(meta.pieces.slice(index * 20, index * 20 + 20)),
          pieceLengthAt(meta, index),
        );
      }
      this.sql.exec(
        `INSERT INTO piece (idx, hash, length, state, attempts) VALUES ${placeholders}`,
        ...bindings,
      );
    }
  }

  private rebuildProgress(task: TaskRow): {
    bits: BitField;
    verifiedBytes: number;
    verifiedPieces: number;
  } {
    const rows = queryAll<{ idx: number; length: number } & Record<string, SqlRowValue>>(
      this.sql,
      "SELECT idx, length FROM piece WHERE state='verified'",
    );
    const bits = new BitField(task.piece_count);
    let verifiedBytes = 0;
    for (const row of rows) {
      if (row.idx >= 0 && row.idx < task.piece_count) {
        bits.set(row.idx);
        verifiedBytes += row.length;
      }
    }

    if (
      rows.length !== task.verified_pieces ||
      verifiedBytes !== task.verified_bytes ||
      !bytesEqual(toUint8Array(task.verified_bitmap), bits.toBytes())
    ) {
      this.flushProgress(task, bits, verifiedBytes, rows.length, Date.now());
    }

    return { bits, verifiedBytes, verifiedPieces: rows.length };
  }

  private flushProgress(
    task: TaskRow,
    bits: BitField,
    verifiedBytes: number,
    verifiedPieces: number,
    now: number,
  ): void {
    this.sql.exec(
      "UPDATE task SET verified_bitmap=?, verified_bytes=?, downloaded_bytes=?, verified_pieces=?, updated_at=? WHERE id=?",
      exactArrayBuffer(bits.toBytes()),
      verifiedBytes,
      verifiedBytes,
      verifiedPieces,
      now,
      task.id,
    );
  }

  private async cleanupStaging(task: TaskRow): Promise<void> {
    this.sql.exec("UPDATE task SET staging_cleaned=1, updated_at=? WHERE id=?", Date.now(), task.id);
  }

  private async expireOutput(task: TaskRow): Promise<void> {
    this.sql.exec("UPDATE piece SET payload=NULL, state='missing', verified_at=NULL, peer=NULL WHERE payload IS NOT NULL");
    this.sql.exec("DELETE FROM meta WHERE key = ?", "torrent");
    await this.env.STORAGE_QUOTA.getByName("account").fetch("https://quota.internal/release", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: task.id }) });
    this.sql.exec(
      "UPDATE task SET output_key=NULL, manifest_key=NULL, verified_bytes=0, verified_pieces=0, verified_bitmap=?, updated_at=? WHERE id=?",
      exactArrayBuffer(new Uint8Array(Math.ceil(task.piece_count / 8))),
      Date.now(),
      task.id,
    );
  }

  // ---------------------------------------------------------------------------
  // Scheduling
  // ---------------------------------------------------------------------------

  private async schedule(at: number): Promise<void> {
    await this.ctx.storage.setAlarm(Math.max(Date.now() + 50, Math.trunc(at)));
  }

  private async ensureAlarm(): Promise<void> {
    const task = getTask(this.sql);
    if (!task) {
      const cached = queryOne<{ value: string } & Record<string, SqlRowValue>>(
        this.sql, "SELECT value FROM meta WHERE key = ?", "torrent",
      );
      const expiresAt = Number(cached?.value ?? 0);
      if (cached && expiresAt > Date.now()) {
        const alarm = await this.ctx.storage.getAlarm();
        if (alarm === null || alarm > expiresAt) await this.schedule(expiresAt);
        return;
      }
      if (cached) this.sql.exec("DELETE FROM meta WHERE key = ?", "torrent");
      await this.ctx.storage.deleteAlarm();
      return;
    }

    if (task.status === "completed") {
      if (task.staging_cleaned === 0) {
        await this.schedule(Date.now() + 60_000);
        return;
      }
      if (task.output_key && task.expires_at) {
        if (Date.now() >= task.expires_at) await this.schedule(Date.now() + 100);
        else await this.schedule(task.expires_at);
        return;
      }
      await this.ctx.storage.deleteAlarm();
      return;
    }

    if (task.status === "queued" || task.status === "paused" || task.status === "failed") {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const existing = await this.ctx.storage.getAlarm();
    if (existing === null) await this.schedule(Date.now() + 1000);
  }

  private async cleanupOrRescheduleMetadataCache(): Promise<void> {
    const cached = queryOne<{ value: string } & Record<string, SqlRowValue>>(
      this.sql, "SELECT value FROM meta WHERE key = ?", "torrent",
    );
    if (!cached) return;
    const expiresAt = Number(cached.value);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      this.sql.exec("DELETE FROM meta WHERE key = ?", "torrent");
      return;
    }
    await this.schedule(expiresAt);
  }

  private async handleWaveError(error: unknown): Promise<void> {
    console.error("torrent wave failed", error);
    const task = getTask(this.sql);
    if (!task) return;
    const failures = task.consecutive_failures + 1;
    const now = Date.now();
    this.sql.exec(
      "UPDATE task SET last_error=?, consecutive_failures=?, updated_at=? WHERE id=?",
      messageOf(error),
      failures,
      now,
      task.id,
    );
    if (task.status === "downloading" || task.status === "finalizing") {
      await this.schedule(now + backoffMs(failures));
    }
  }

  private statusJson(task: TaskRow, includeBits = false): Record<string, unknown> {
    const verifiedBytes = Math.min(task.verified_bytes, task.wanted_bytes);
    const leftBytes = Math.max(0, task.wanted_bytes - verifiedBytes);
    const peerCount =
      queryOne<{ n: number } & Record<string, SqlRowValue>>(
        this.sql,
        "SELECT COUNT(*) AS n FROM peer WHERE banned_until IS NULL OR banned_until < ?",
        Date.now(),
      )?.n ?? 0;
    const trackerRows = queryAll<{ url: string; last_error: string | null } & Record<string, SqlRowValue>>(
      this.sql,
      "SELECT url, last_error FROM tracker ORDER BY tier ASC, url ASC",
    );
    const trackers = trackerRows.map((row) => row.url);
    const trackerErrors = trackerRows
      .filter((row) => row.last_error)
      .slice(0, 3)
      .map((row) => `${row.url}: ${row.last_error}`);
    const peerErrors = queryAll<{ addr: string; last_error: string | null } & Record<string, SqlRowValue>>(
      this.sql,
      "SELECT addr, last_error FROM peer WHERE last_error IS NOT NULL ORDER BY last_seen DESC LIMIT 3",
    ).map((row) => `${row.addr}: ${row.last_error}`);
    const peerTotals = queryOne<{ handshakes: number; bytes: number; failures: number } & Record<string, SqlRowValue>>(
      this.sql,
      "SELECT COALESCE(SUM(success_count), 0) AS handshakes, COALESCE(SUM(downloaded), 0) AS bytes, COALESCE(SUM(fail_count), 0) AS failures FROM peer",
    );
    const storedPieceBytes = Number(queryOne<{ bytes: number } & Record<string, SqlRowValue>>(
      this.sql,
      "SELECT COALESCE(SUM(length), 0) AS bytes FROM piece WHERE payload IS NOT NULL",
    )?.bytes ?? 0);
    const outputStoredBytes = task.output_key ? storedPieceBytes : 0;
    const manifestBytes = 0;
    const effectiveRetainHours =
      task.expires_at && task.completed_at
        ? Math.max(0, (task.expires_at - task.completed_at) / 3_600_000)
        : null;
    const expiryCapped =
      effectiveRetainHours !== null && effectiveRetainHours + 0.01 < task.retain_hours;
    const selection = safeJson<StoredSelection>(task.selection_json);
    const allFiles = safeJsonArray<TorrentFile>(task.files_json).map((file) => ({
      ...file,
      selected: selection
        ? selection.ranges.some(
            (range) =>
              Math.max(file.offset, range.start) <
              Math.min(file.offset + file.length, range.start + range.length),
          )
        : true,
    }));
    const files = allFiles.slice(0, 1000);
    const selectedFiles = allFiles.filter((file) => file.selected && !file.padding);
    const singleRange = selection && selection.ranges.length === 1 ? selection.ranges[0] : null;
    const mediaFile = singleRange && selectedFiles.length === 1 ? selectedFiles[0] : null;
    const mediaMime = mediaFile ? mimeForPath(mediaFile.path) : null;
    const mediaPlayable = Boolean(
      mediaFile &&
      mediaMime &&
      singleRange &&
      singleRange.start === mediaFile.offset &&
      singleRange.length === mediaFile.length,
    );

    const usage = {
      torrentBytes: task.torrent_bytes,
      stagingBytes: 0,
      outputBytes: outputStoredBytes,
      doRequests: task.do_requests,
      alarmCount: task.alarm_count,
      waveDurationMs: task.wave_duration_ms,
      trackerRequests: task.tracker_requests,
      peerConnections: task.peer_connections,
      wantedPieces: task.wanted_pieces,
      verifiedPieces: task.verified_pieces,
    };
    const estimatedCost = null;

    return {
      id: task.id,
      infoHash: task.id,
      name: task.name,
      status: task.status,
      freeOnly: task.free_only === 1,
      retainHours: task.retain_hours,
      expiresAt: task.expires_at,
      effectiveRetainHours,
      expiryCapped,
      outputDeleted: task.status === "completed" && !task.output_key,
      pieceLength: task.piece_length,
      pieceCount: task.piece_count,
      totalLength: task.total_length,
      wantedPieces: task.wanted_pieces,
      verifiedPieces: task.verified_pieces,
      wantedBytes: task.wanted_bytes,
      verifiedBytes,
      downloadedBytes: task.downloaded_bytes,
      leftBytes,
      outputBytes: task.output_bytes,
      progress: task.wanted_bytes > 0 ? verifiedBytes / task.wanted_bytes : 0,
      // peerCount is the number of tracker-discovered candidates, not live sockets.
      peerCount,
      discoveredPeerCount: peerCount,
      // Keep discovery, successful handshakes and actual payload separate.
      peerConnectionAttempts: task.peer_connections,
      successfulPeerHandshakes: Number(peerTotals?.handshakes ?? 0),
      peerBytesReceived: Number(peerTotals?.bytes ?? 0),
      peerConnectionFailures: Number(peerTotals?.failures ?? 0),
      peerErrors,
      trackerCount: trackerRows.length,
      trackerSuccesses: trackerRows.filter((row) => !row.last_error).length,
      trackerErrors,
      waveCount: task.wave_count,
      announcements: task.announcements,
      consecutiveFailures: task.consecutive_failures,
      lastError: task.last_error,
      outputKey: task.output_key,
      manifestKey: task.manifest_key,
      createdAt: task.created_at,
      updatedAt: task.updated_at,
      startedAt: task.started_at,
      completedAt: task.completed_at,
      files,
      fileCount: allFiles.length,
      filesTruncated: allFiles.length > files.length,
      media: {
        playable: mediaPlayable,
        mime: mediaPlayable ? mediaMime : null,
        path: mediaFile?.path ?? null,
      },
      trackers,
      selection,
      usage: {
        ...usage,
        storedBytes: task.torrent_bytes + usage.stagingBytes + outputStoredBytes + manifestBytes,
      },
      estimatedCost,
      ...(includeBits ? { verifiedBitmap: toHex(toUint8Array(task.verified_bitmap)) } : {}),
    };
  }

  private get maxPeers(): number {
    return clamp(parsePositiveInt(this.env.MAX_PEERS, LIMITS.maxPeers), 1, LIMITS.maxPeers);
  }

  private get maxWaveBytes(): number {
    return clamp(
      parsePositiveInt(this.env.MAX_WAVE_BYTES, LIMITS.maxWaveBytes),
      MIN_WAVE_BYTES,
      MAX_WAVE_BYTES,
    );
  }


}

// -----------------------------------------------------------------------------
// Small utilities
// -----------------------------------------------------------------------------

function backoffMs(failures: number): number {
  return Math.min(15 * 60_000, 30_000 * 2 ** Math.min(Math.max(0, failures - 1), 5));
}

function shuffle<T>(values: T[]): T[] {
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = values[i];
    values[i] = values[j];
    values[j] = tmp;
  }
  return values;
}

function safeJson<T>(value: string): T | null {
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function safeJsonArray<T>(value: string): T[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function isNoSuchUpload(error: unknown): boolean {
  const text = messageOf(error);
  return /NoSuchUpload|no such upload|specified upload does not exist/i.test(text);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
