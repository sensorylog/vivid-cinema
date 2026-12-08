import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env";

const ACCOUNT_STORAGE_BUDGET_BYTES = 4_000_000_000;

interface Reservation {
  id: string;
  bytes: number;
}

/**
 * Serializes account-wide storage reservations across torrent sessions.
 * A single Durable Object is the consistency boundary: concurrent reservations
 * cannot each observe the same free capacity and over-commit the account.
 */
export class StorageQuota extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS reservation (
        id TEXT PRIMARY KEY,
        bytes INTEGER NOT NULL CHECK (bytes > 0),
        created_at INTEGER NOT NULL
      )
    `);
  }

  override async fetch(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/status") return this.status();
      if (request.method === "POST" && url.pathname === "/self-test") return this.selfTest();
      if (request.method === "POST" && url.pathname === "/reserve") {
        return this.reserve((await request.json()) as Reservation);
      }
      if (request.method === "POST" && url.pathname === "/release") {
        const body = (await request.json()) as { id?: string };
        return this.release(body.id ?? "");
      }
      return json({ error: "not found" }, 404);
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error) }, 400);
    }
  }


  /**
   * Safe live-runtime probe for the deployed SQLite Durable Object binding.
   * Writes four bytes, reads them back, and deletes the probe row atomically.
   * It does not touch download tasks or reserve account storage.
   */
  private selfTest(): Response {
    const probeId = "runtime-self-test";
    const expected = new Uint8Array([0x56, 0x49, 0x56, 0x49]);
    const probe: { actual: Uint8Array | null } = { actual: null };

    this.ctx.storage.transactionSync(() => {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS sqlite_runtime_probe (
          id TEXT PRIMARY KEY,
          payload BLOB NOT NULL
        )
      `);
      const payload = expected.slice().buffer;
      this.sql.exec(
        "INSERT OR REPLACE INTO sqlite_runtime_probe (id, payload) VALUES (?, ?)",
        probeId,
        payload,
      );
      const row = this.sql.exec<{ payload: ArrayBuffer }>(
        "SELECT payload FROM sqlite_runtime_probe WHERE id = ?",
        probeId,
      ).toArray()[0];
      if (row?.payload) probe.actual = new Uint8Array(row.payload).slice();
      this.sql.exec("DELETE FROM sqlite_runtime_probe WHERE id = ?", probeId);
    });

    const actual = probe.actual;
    const passed = actual !== null &&
      actual.length === expected.length &&
      actual.every((byte, index) => byte === expected[index]);
    return json({
      ok: passed,
      test: "durable-object-sqlite-write-read-delete",
      bytesWritten: expected.length,
      bytesRead: actual?.length ?? 0,
      cleanedUp: true,
      note: "This verifies the deployed SQLite binding only; it does not verify torrent downloads.",
    }, passed ? 200 : 500);
  }

  private reserve(input: Reservation): Response {
    if (!/^[0-9a-f]{40}$/.test(input.id)) return json({ error: "invalid reservation id" }, 400);
    if (!Number.isSafeInteger(input.bytes) || input.bytes < 1) {
      return json({ error: "reservation bytes must be a positive safe integer" }, 400);
    }
    if (input.bytes > ACCOUNT_STORAGE_BUDGET_BYTES) {
      return json({ error: "requested download exceeds the account storage safety budget" }, 413);
    }

    let usedBytes = 0;
    let reused = false;
    this.ctx.storage.transactionSync(() => {
      const existing = this.sql.exec<{ bytes: number }>(
        "SELECT bytes FROM reservation WHERE id = ?", input.id,
      ).toArray()[0];
      if (existing) {
        if (existing.bytes !== input.bytes) {
          throw new Error("reservation already exists with a different byte count");
        }
        reused = true;
        usedBytes = this.totalReservedBytes();
        return;
      }
      const used = this.totalReservedBytes();
      if (used + input.bytes > ACCOUNT_STORAGE_BUDGET_BYTES) {
        throw new Error(
          `account storage safety budget exceeded: ${used} reserved, ${input.bytes} requested, ${ACCOUNT_STORAGE_BUDGET_BYTES} byte ceiling`,
        );
      }
      this.sql.exec(
        "INSERT INTO reservation (id, bytes, created_at) VALUES (?, ?, ?)",
        input.id, input.bytes, Date.now(),
      );
      usedBytes = used + input.bytes;
    });
    return json({ ok: true, usedBytes, reservedBytes: input.bytes, reused });
  }

  private release(id: string): Response {
    if (!/^[0-9a-f]{40}$/.test(id)) return json({ error: "invalid reservation id" }, 400);
    let releasedBytes = 0;
    let usedBytes = 0;
    this.ctx.storage.transactionSync(() => {
      const before = this.totalReservedBytes();
      this.sql.exec("DELETE FROM reservation WHERE id = ?", id);
      usedBytes = this.totalReservedBytes();
      releasedBytes = before - usedBytes;
    });
    return json({ ok: true, releasedBytes, usedBytes });
  }

  private status(): Response {
    const usedBytes = this.totalReservedBytes();
    return json({
      usedBytes,
      budgetBytes: ACCOUNT_STORAGE_BUDGET_BYTES,
      availableBytes: Math.max(0, ACCOUNT_STORAGE_BUDGET_BYTES - usedBytes),
      reservations: this.sql.exec<{ count: number }>(
        "SELECT COUNT(*) AS count FROM reservation",
      ).toArray()[0]?.count ?? 0,
    });
  }

  private totalReservedBytes(): number {
    return Number(this.sql.exec<{ total: number }>(
      "SELECT COALESCE(SUM(bytes), 0) AS total FROM reservation",
    ).toArray()[0]?.total ?? 0);
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
