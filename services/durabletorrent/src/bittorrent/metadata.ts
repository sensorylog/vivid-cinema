import { asDict, asNumber, decodeBencode, encodeBencode, type BencodeValue } from "./bencode";
import { announceTracker, type TrackerPeer } from "./tracker";
import { PeerWire } from "./peer-wire";
import {
  buildExtendedHandshake,
  buildExtendedMessage,
  MessageId,
  supportsExtendedProtocol,
} from "./peer-frames";
import { bytesEqual, concatBytes } from "../lib/bytes";
import { sha1Bytes } from "../lib/hash";
import { LIMITS } from "../lib/limits";

const UT_METADATA_ID = 1; // The extended message ID we advertise to peers.
const METADATA_PIECE_SIZE = 16 * 1024;
const MAX_METADATA_BYTES = LIMITS.maxTorrentBytes;
const MAX_METADATA_PIECES = Math.ceil(MAX_METADATA_BYTES / METADATA_PIECE_SIZE);
const METADATA_PIPELINE = 4;

export interface MetadataFetchOptions {
  infoHash: Uint8Array;
  trackers: string[];
  peerId: Uint8Array;
  /** Overall budget for tracker announces plus peer attempts. */
  timeoutMs?: number;
  log?: (message: string) => void;
}

export interface MetadataFetchResult {
  /** Raw bencoded `info` dictionary, sha1-verified against the magnet. */
  infoBytes: Uint8Array;
  peerHost: string;
  peerPort: number;
  peerCount: number;
}

interface PeerAttemptOptions extends MetadataFetchOptions {
  host: string;
  port: number;
  deadline: number;
  log: (message: string) => void;
}

/**
 * Resolve a magnet's metadata through BEP 9 (ut_metadata) over TCP.
 *
 * Workers has no UDP/DHT, so discovery comes only from the HTTP(S) trackers in
 * the magnet or supplied by the user. The returned bytes are the exact bencoded
 * `info` dictionary and are verified with SHA-1 against the magnet info hash.
 */
export async function fetchMetadata(options: MetadataFetchOptions): Promise<MetadataFetchResult> {
  const log = options.log ?? ((message: string) => console.log(message));
  const deadline = Date.now() + (options.timeoutMs ?? 45_000);

  if (options.trackers.length === 0) {
    throw new Error(
      "magnet has no HTTP(S) tracker; DHT is not available on Workers, so add a tracker URL explicitly",
    );
  }

  const peers = new Map<string, TrackerPeer>();
  const trackerErrors: string[] = [];
  // Announce to a bounded set concurrently. Sequential announces wasted most of
  // the 45-second metadata budget on dead/Cloudflare-blocked trackers before a
  // single peer connection was attempted.
  const trackerResults = await Promise.allSettled(
    options.trackers.slice(0, 6).map(async (tracker) => {
      const remaining = deadline - Date.now();
      if (remaining <= 1000) throw new Error("metadata discovery deadline reached");
      const response = await announceTracker({
        trackerUrl: tracker,
        infoHash: options.infoHash,
        peerId: options.peerId,
        port: 6881,
        uploaded: 0,
        downloaded: 0,
        left: 1,
        event: "started",
        numwant: 100,
        timeoutMs: Math.min(7000, remaining),
      });
      log(`metadata tracker ${tracker} returned ${response.peers.length} peers`);
      return { tracker, peers: response.peers };
    }),
  );
  for (let index = 0; index < trackerResults.length; index++) {
    const result = trackerResults[index];
    if (result.status === "fulfilled") {
      for (const peer of result.value.peers) peers.set(`${peer.host}:${peer.port}`, peer);
    } else {
      const tracker = options.trackers[index];
      const message = result.reason instanceof Error ? result.reason.message : String(result.reason);
      trackerErrors.push(`${tracker}: ${message}`);
      log(`metadata tracker failed: ${tracker}: ${message}`);
    }
  }

  if (peers.size === 0) {
    const detail = trackerErrors.slice(0, 3).join("; ");
    throw new Error(`no peers discovered for magnet metadata${detail ? ` (${detail})` : ""}`);
  }

  const candidates = shuffle([...peers.values()]).slice(0, 24);
  const errors: string[] = [];
  let winner: MetadataFetchResult | null = null;
  let resolveWinner: ((result: MetadataFetchResult) => void) | null = null;
  const winnerPromise = new Promise<MetadataFetchResult>((resolve) => {
    resolveWinner = resolve;
  });

  const worker = async (): Promise<void> => {
    while (!winner && Date.now() < deadline) {
      const peer = candidates.pop();
      if (!peer) return;
      try {
        const result = await fetchMetadataFromPeer({
          ...options,
          host: peer.host,
          port: peer.port,
          deadline,
          log,
        });
        if (!winner) {
          winner = { ...result, peerCount: peers.size };
          resolveWinner?.(winner);
        }
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`${peer.host}:${peer.port}: ${message}`);
        log(`metadata peer failed ${peer.host}:${peer.port}: ${message}`);
      }
    }
  };

  const all = Promise.allSettled([worker(), worker(), worker(), worker()]);
  const first = await Promise.race([winnerPromise, all.then(() => null)]);
  if (first) return first;

  const detail = errors.slice(0, 3).join("; ");
  throw new Error(`could not fetch magnet metadata${detail ? ` (${detail})` : ""}`);
}

async function fetchMetadataFromPeer(options: PeerAttemptOptions): Promise<MetadataFetchResult> {
  const peerDeadline = Math.min(options.deadline, Date.now() + 15_000);
  const connection = await PeerWire.connectAndHandshake({
    host: options.host,
    port: options.port,
    infoHash: options.infoHash,
    peerId: options.peerId,
    extended: true,
    // Keep connect + handshake inside this peer's 15-second budget. Previously
    // the independent 15s connect and 10s handshake timers could overrun it.
    connectTimeoutMs: Math.min(8_000, Math.max(1_000, peerDeadline - Date.now() - 2_000)),
    handshakeTimeoutMs: Math.max(1_000, Math.min(7_000, peerDeadline - Date.now())),
  });
  const wire = connection.wire;

  try {
    if (!supportsExtendedProtocol(connection.handshake.reserved)) {
      throw new Error("peer does not support BEP 10 extended protocol");
    }

    const extendedHandshake = encodeBencode(
      new Map<string, BencodeValue>([
        ["m", new Map<string, BencodeValue>([["ut_metadata", UT_METADATA_ID]])],
      ]),
    );
    await wire.send(buildExtendedHandshake(extendedHandshake));

    let peerMetadataId: number | undefined;
    let metadataSize: number | undefined;
    const handshakeDeadline = Math.min(peerDeadline, Date.now() + 10_000);

    while (peerMetadataId === undefined || metadataSize === undefined) {
      const message = await wire.nextMessage(handshakeDeadline);
      if (message.id !== MessageId.Extended || message.payload.length < 2) continue;
      if (message.payload[0] !== 0) continue;

      const decoded = decodeBencode(message.payload.subarray(1), { allowTrailing: true });
      const dict = asDict(decoded.value);
      if (!dict) continue;
      const mapping = asDict(dict.get("m"));
      const id = asNumber(mapping?.get("ut_metadata"));
      const size = asNumber(dict.get("metadata_size"));
      if (id && size) {
        peerMetadataId = id;
        metadataSize = size;
      }
    }

    if (!metadataSize || metadataSize <= 0 || metadataSize > MAX_METADATA_BYTES) {
      throw new Error(`peer advertised an invalid metadata size: ${metadataSize}`);
    }
    const pieceCount = Math.ceil(metadataSize / METADATA_PIECE_SIZE);
    if (pieceCount > MAX_METADATA_PIECES) throw new Error("metadata piece count is too large");

    const pieces = new Map<number, Uint8Array>();
    const pending = new Set<number>();
    const retries = new Map<number, number>();
    const retryQueue: number[] = [];
    let nextPiece = 0;

    const fillPipeline = async (): Promise<void> => {
      while (pending.size < METADATA_PIPELINE) {
        const pieceIndex = retryQueue.length > 0
          ? retryQueue.shift()!
          : nextPiece < pieceCount ? nextPiece++ : -1;
        if (pieceIndex < 0) break;
        if (pieces.has(pieceIndex) || pending.has(pieceIndex)) continue;
        const request = encodeBencode(
          new Map<string, BencodeValue>([
            ["msg_type", 0],
            ["piece", pieceIndex],
          ]),
        );
        pending.add(pieceIndex);
        await wire.send(buildExtendedMessage(peerMetadataId!, request));
      }
    };

    while (pieces.size < pieceCount) {
      if (Date.now() > peerDeadline) throw new Error("metadata exchange timed out");
      await fillPipeline();
      if (pending.size === 0) throw new Error("peer rejected all outstanding metadata pieces");

      const message = await wire.nextMessage(Math.min(peerDeadline, Date.now() + 10_000));
      if (message.id !== MessageId.Extended || message.payload.length < 2) continue;
      if (message.payload[0] !== UT_METADATA_ID) continue;

      const decoded = decodeBencode(message.payload.subarray(1), { allowTrailing: true });
      const dict = asDict(decoded.value);
      if (!dict) continue;
      const messageType = asNumber(dict.get("msg_type"));
      const pieceIndex = asNumber(dict.get("piece"));
      if (pieceIndex === undefined || pieceIndex < 0 || pieceIndex >= pieceCount) continue;

      if (messageType === 2) {
        if (pending.delete(pieceIndex)) {
          const attempt = (retries.get(pieceIndex) ?? 0) + 1;
          retries.set(pieceIndex, attempt);
          if (attempt <= 1) retryQueue.push(pieceIndex);
          else throw new Error(`peer rejected metadata piece ${pieceIndex}`);
        }
        continue;
      }
      if (messageType !== 1 || !pending.has(pieceIndex)) continue;

      const data = message.payload.subarray(1 + decoded.consumed);
      const expectedLength = Math.min(
        METADATA_PIECE_SIZE,
        metadataSize - pieceIndex * METADATA_PIECE_SIZE,
      );
      if (data.length !== expectedLength) {
        pending.delete(pieceIndex);
        const attempt = (retries.get(pieceIndex) ?? 0) + 1;
        retries.set(pieceIndex, attempt);
        if (attempt <= 1) retryQueue.push(pieceIndex);
        else throw new Error(`peer returned an invalid metadata piece length for piece ${pieceIndex}`);
        continue;
      }

      pieces.set(pieceIndex, data.slice());
      pending.delete(pieceIndex);
    }

    const chunks: Uint8Array[] = [];
    for (let i = 0; i < pieceCount; i++) {
      const piece = pieces.get(i);
      if (!piece) throw new Error(`metadata piece ${i} is missing`);
      chunks.push(piece);
    }
    const infoBytes = concatBytes(chunks);
    if (infoBytes.length !== metadataSize) throw new Error("metadata length mismatch");

    const hash = await sha1Bytes(infoBytes);
    if (!bytesEqual(hash, options.infoHash)) {
      throw new Error("metadata SHA-1 does not match the magnet info hash");
    }

    return {
      infoBytes,
      peerHost: options.host,
      peerPort: options.port,
      peerCount: 0,
    };
  } finally {
    await wire.close();
  }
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
