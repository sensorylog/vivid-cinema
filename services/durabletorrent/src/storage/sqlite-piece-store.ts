/**
 * A bounded, resumable piece spool backed only by a Durable Object's SQLite
 * storage. This is a Phase 1 prototype; production integration must add an
 * account-wide reservation coordinator before enabling public downloads.
 */
export const MAX_SQLITE_PIECE_BYTES = 4 * 1024 * 1024;

export class SqlitePieceQuotaError extends Error {
  constructor(message = "SQLite piece-storage budget exceeded") {
    super(message);
    this.name = "SqlitePieceQuotaError";
  }
}

export class SqlitePieceStore {
  private readonly sql: SqlStorage;
  private readonly maxBytes: number;

  constructor(sql: SqlStorage, maxBytes: number) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
      throw new RangeError("maxBytes must be a positive safe integer");
    }
    this.sql = sql;
    this.maxBytes = maxBytes;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS download_piece_blob (
        piece_index INTEGER PRIMARY KEY,
        payload BLOB NOT NULL,
        byte_length INTEGER NOT NULL CHECK (byte_length > 0)
      )
    `);
  }

  get usedBytes(): number {
    const row = this.sql
      .exec<{ total_bytes: number }>("SELECT COALESCE(SUM(byte_length), 0) AS total_bytes FROM download_piece_blob")
      .toArray()[0];
    return Number(row?.total_bytes || 0);
  }

  get pieceCount(): number {
    const row = this.sql
      .exec<{ piece_count: number }>("SELECT COUNT(*) AS piece_count FROM download_piece_blob")
      .toArray()[0];
    return Number(row?.piece_count || 0);
  }

  put(pieceIndex: number, bytes: Uint8Array): number {
    this.validateIndex(pieceIndex);
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
      throw new TypeError("Piece payload must be a non-empty Uint8Array");
    }
    if (bytes.byteLength > MAX_SQLITE_PIECE_BYTES) {
      throw new RangeError("Piece exceeds the 4 MiB prototype limit");
    }

    const previous = this.sql
      .exec<{ byte_length: number }>("SELECT byte_length FROM download_piece_blob WHERE piece_index = ?", pieceIndex)
      .toArray()[0];
    const previousBytes = Number(previous?.byte_length || 0);
    const nextBytes = this.usedBytes - previousBytes + bytes.byteLength;
    if (nextBytes > this.maxBytes) throw new SqlitePieceQuotaError();

    // Bind a standalone ArrayBuffer: Cloudflare SqlStorage accepts ArrayBuffer
    // values for SQLite BLOB columns, and copying avoids retaining caller memory.
    const copy = bytes.slice();
    const payload = new ArrayBuffer(copy.byteLength);
    new Uint8Array(payload).set(copy);
    this.sql.exec(
      `INSERT INTO download_piece_blob (piece_index, payload, byte_length)
       VALUES (?, ?, ?)
       ON CONFLICT(piece_index) DO UPDATE SET
         payload = excluded.payload,
         byte_length = excluded.byte_length`,
      pieceIndex,
      payload,
      copy.byteLength,
    );
    return nextBytes;
  }

  get(pieceIndex: number): Uint8Array | null {
    this.validateIndex(pieceIndex);
    const row = this.sql
      .exec<{ payload: ArrayBuffer }>("SELECT payload FROM download_piece_blob WHERE piece_index = ?", pieceIndex)
      .toArray()[0];
    if (!row?.payload) return null;
    return new Uint8Array(row.payload).slice();
  }

  delete(pieceIndex: number): boolean {
    this.validateIndex(pieceIndex);
    const row = this.sql
      .exec<{ byte_length: number }>("SELECT byte_length FROM download_piece_blob WHERE piece_index = ?", pieceIndex)
      .toArray()[0];
    if (!row) return false;
    this.sql.exec("DELETE FROM download_piece_blob WHERE piece_index = ?", pieceIndex);
    return true;
  }

  clear(): void {
    this.sql.exec("DELETE FROM download_piece_blob");
  }

  private validateIndex(pieceIndex: number): void {
    if (!Number.isSafeInteger(pieceIndex) || pieceIndex < 0) {
      throw new RangeError("pieceIndex must be a non-negative safe integer");
    }
  }
}
