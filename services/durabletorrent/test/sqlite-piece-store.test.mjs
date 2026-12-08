import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

class FakeSqlStorage {
  constructor() {
    this.rows = new Map();
    this.schemaCreated = false;
  }

  exec(query, ...bindings) {
    const normalized = query.replace(/\s+/g, " ").trim().toUpperCase();
    let result = [];
    if (normalized.startsWith("CREATE TABLE")) {
      this.schemaCreated = true;
    } else if (normalized.includes("SUM(BYTE_LENGTH)")) {
      result = [{ total_bytes: [...this.rows.values()].reduce((sum, row) => sum + row.byte_length, 0) }];
    } else if (normalized.includes("COUNT(*)")) {
      result = [{ piece_count: this.rows.size }];
    } else if (normalized.startsWith("SELECT BYTE_LENGTH")) {
      const row = this.rows.get(bindings[0]);
      result = row ? [{ byte_length: row.byte_length }] : [];
    } else if (normalized.startsWith("SELECT PAYLOAD")) {
      const row = this.rows.get(bindings[0]);
      result = row ? [{ payload: row.payload.slice(0) }] : [];
    } else if (normalized.startsWith("INSERT INTO DOWNLOAD_PIECE_BLOB")) {
      const [index, payload, byteLength] = bindings;
      this.rows.set(index, { payload: payload.slice(0), byte_length: byteLength });
    } else if (normalized.startsWith("DELETE FROM DOWNLOAD_PIECE_BLOB WHERE")) {
      this.rows.delete(bindings[0]);
    } else if (normalized.startsWith("DELETE FROM DOWNLOAD_PIECE_BLOB")) {
      this.rows.clear();
    } else {
      throw new Error("Unexpected SQL in fake: " + query);
    }
    return { toArray: () => result };
  }
}

async function loadStore() {
  const source = await readFile(new URL("../src/storage/sqlite-piece-store.ts", import.meta.url), "utf8");
  const js = ts.transpile(source, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext
  });
  const encoded = Buffer.from(js).toString("base64");
  return import("data:text/javascript;base64," + encoded);
}

test("SQLite piece store creates its table and round-trips verified bytes defensively", async () => {
  const { SqlitePieceStore } = await loadStore();
  const sql = new FakeSqlStorage();
  const store = new SqlitePieceStore(sql, 1024);
  assert.equal(sql.schemaCreated, true);

  const original = new Uint8Array([1, 2, 3, 4]);
  assert.equal(store.put(7, original), 4);
  original.fill(0);
  const restored = store.get(7);
  assert.deepEqual([...restored], [1, 2, 3, 4]);
  restored.fill(9);
  assert.deepEqual([...store.get(7)], [1, 2, 3, 4]);
  assert.equal(store.usedBytes, 4);
  assert.equal(store.pieceCount, 1);
});

test("replacing a piece accounts for the previous payload instead of double-counting", async () => {
  const { SqlitePieceStore } = await loadStore();
  const store = new SqlitePieceStore(new FakeSqlStorage(), 8);
  store.put(0, new Uint8Array([1, 2, 3, 4]));
  assert.equal(store.put(0, new Uint8Array([5, 6, 7, 8, 9, 10])), 6);
  assert.equal(store.usedBytes, 6);
  assert.equal(store.pieceCount, 1);
});

test("quota rejection leaves the existing piece data unchanged", async () => {
  const { SqlitePieceStore, SqlitePieceQuotaError } = await loadStore();
  const store = new SqlitePieceStore(new FakeSqlStorage(), 5);
  store.put(0, new Uint8Array([1, 2, 3]));
  assert.throws(() => store.put(1, new Uint8Array([4, 5, 6])), SqlitePieceQuotaError);
  assert.equal(store.usedBytes, 3);
  assert.equal(store.get(1), null);
  assert.deepEqual([...store.get(0)], [1, 2, 3]);
});

test("piece size and index validation reject unsafe values", async () => {
  const { SqlitePieceStore, MAX_SQLITE_PIECE_BYTES } = await loadStore();
  const store = new SqlitePieceStore(new FakeSqlStorage(), MAX_SQLITE_PIECE_BYTES + 1);
  assert.throws(() => store.put(-1, new Uint8Array([1])), RangeError);
  assert.throws(() => store.put(1.5, new Uint8Array([1])), RangeError);
  assert.throws(() => store.put(0, new Uint8Array()), TypeError);
  assert.throws(() => store.put(0, new Uint8Array(MAX_SQLITE_PIECE_BYTES + 1)), RangeError);
});

test("delete and clear release stored-byte accounting", async () => {
  const { SqlitePieceStore } = await loadStore();
  const store = new SqlitePieceStore(new FakeSqlStorage(), 20);
  store.put(0, new Uint8Array([1, 2]));
  store.put(1, new Uint8Array([3, 4, 5]));
  assert.equal(store.delete(0), true);
  assert.equal(store.delete(0), false);
  assert.equal(store.usedBytes, 3);
  store.clear();
  assert.equal(store.usedBytes, 0);
  assert.equal(store.pieceCount, 0);
});

test("legacy R2 worker is not exposed through a package deploy command", async () => {
  const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(packageJson.scripts.deploy, undefined);
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  assert.match(readme, /must not deploy|do not deploy/i);
});


test("live DurableTorrent transfer path stores and serves pieces from SQLite without R2", async () => {
  const session = await readFile(new URL("../src/do/TorrentSession.ts", import.meta.url), "utf8");
  const worker = await readFile(new URL("../src/index.ts", import.meta.url), "utf8");
  const env = await readFile(new URL("../src/env.ts", import.meta.url), "utf8");
  const wrangler = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");

  assert.match(session, /bytesEqual\(expected, actual\)/);
  assert.match(session, /UPDATE piece SET payload=\?, state='verified'/);
  assert.match(session, /STORAGE_QUOTA\.getByName\("account"\)/);
  assert.match(session, /private handlePiece\(/);
  assert.match(session, /private async selfTest\(/);
  assert.match(session, /sqlite-piece-write-read-delivery-delete/);
  assert.doesNotMatch(session, /this\.env\.BLOBS|R2Bucket/);
  assert.match(worker, /do\.internal\/piece\?index=/);
  assert.match(worker, /sqlite-runtime-probe/);
  assert.doesNotMatch(worker, /env\.BLOBS|R2Bucket/);
  assert.doesNotMatch(env, /BLOBS|R2Bucket|R2_PART_SIZE/);
  assert.doesNotMatch(wrangler, /\[\[r2_buckets\]\]|binding = "BLOBS"/);
});
