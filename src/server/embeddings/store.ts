/**
 * SQLite persistence and in-memory vector cache for `ws_thread_embedding`.
 *
 * Raw vectors are stored as little-endian L2-normalized `Float32Array` BLOBs
 * (`dimensions * 4` bytes per thread). Centered vectors (corpus mean subtracted
 * and re-normalized) are derived lazily in memory and invalidated on any write.
 */
import {
  computeCenteredVectors,
  normalizeVector,
} from "../../domain/threadEmbeddings.ts";
import type { Database } from "../db.ts";

export type StoredThreadSignals = {
  readonly files: readonly string[];
  readonly mentions: readonly string[];
  readonly revision: number | null;
};

export type StoredThreadEmbedding = {
  readonly threadId: string;
  readonly model: string;
  readonly dimensions: number;
  readonly contentHash: string;
  readonly vector: Float32Array;
  readonly signals: StoredThreadSignals | null;
  readonly embeddedAt: number;
};

type DbRow = {
  thread_id: string;
  model: string;
  dimensions: number;
  content_hash: string;
  vector: Buffer;
  files_json: string | null;
  mentions_json: string | null;
  signals_revision: number | null;
  embedded_at: number;
};

/** Encodes a `Float32Array` as a little-endian Node `Buffer`. */
export function vectorToBlob(vector: Float32Array): Buffer {
  const copy = new Uint8Array(vector.byteLength);
  copy.set(new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength));
  return Buffer.from(copy);
}

/** Decodes a SQLite BLOB back into an aligned `Float32Array`, or `null` if corrupt. */
export function blobToVector(
  blob: Buffer | Uint8Array | null,
  expectedDimensions: number,
): Float32Array | null {
  if (!blob || blob.byteLength !== expectedDimensions * 4) return null;
  const aligned = new ArrayBuffer(blob.byteLength);
  new Uint8Array(aligned).set(
    new Uint8Array(blob.buffer, blob.byteOffset, blob.byteLength),
  );
  return new Float32Array(aligned);
}

function parseStringArray(raw: string | null): string[] | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return null;
  }
}

export class ThreadEmbeddingStore {
  private loaded = false;
  private readonly raw = new Map<string, Float32Array>();
  private readonly hashes = new Map<string, string>();
  private readonly embeddedTimes = new Map<string, number>();
  private readonly signalCache = new Map<string, StoredThreadSignals>();
  /** Reverse index: targetThreadId -> set of threadIds that explicitly mention it. */
  private readonly mentionedBy = new Map<string, Set<string>>();
  private centeredCache: Map<string, Float32Array> | null = null;

  constructor(
    private readonly db: Database,
    readonly model: string,
    readonly dimensions: number,
  ) {}

  private indexMentions(
    sourceThreadId: string,
    previous: readonly string[] | undefined,
    next: readonly string[] | undefined,
  ): void {
    if (previous) {
      for (const target of previous) {
        const set = this.mentionedBy.get(target);
        if (!set) continue;
        set.delete(sourceThreadId);
        if (set.size === 0) this.mentionedBy.delete(target);
      }
    }
    if (next) {
      for (const target of next) {
        let set = this.mentionedBy.get(target);
        if (!set) {
          set = new Set();
          this.mentionedBy.set(target, set);
        }
        set.add(sourceThreadId);
      }
    }
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    const rows = this.db
      .prepare(
        `SELECT thread_id, model, dimensions, content_hash, vector,
                files_json, mentions_json, signals_revision, embedded_at
         FROM ws_thread_embedding
         WHERE model = ? AND dimensions = ?`,
      )
      .all(this.model, this.dimensions) as DbRow[];
    for (const row of rows) {
      const vec = blobToVector(row.vector, this.dimensions);
      if (!vec) continue;
      this.raw.set(row.thread_id, vec);
      this.hashes.set(row.thread_id, row.content_hash);
      this.embeddedTimes.set(row.thread_id, row.embedded_at);
      const files = parseStringArray(row.files_json);
      const mentions = parseStringArray(row.mentions_json);
      if (files !== null && mentions !== null) {
        this.signalCache.set(row.thread_id, {
          files,
          mentions,
          revision: row.signals_revision,
        });
        this.indexMentions(row.thread_id, undefined, mentions);
      }
    }
  }

  /** Number of embedded threads loaded for the active `(model, dimensions)`. */
  count(): number {
    this.ensureLoaded();
    return this.raw.size;
  }

  /** True when `threadId` already has a stored vector matching `contentHash`. */
  hasCurrent(threadId: string, contentHash: string): boolean {
    this.ensureLoaded();
    return this.hashes.get(threadId) === contentHash;
  }

  /** True when `threadId` has any stored vector for the active `(model, dimensions)`. */
  hasVector(threadId: string): boolean {
    this.ensureLoaded();
    return this.raw.has(threadId);
  }

  /** Epoch ms when `threadId`'s current vector was written, or `null`. */
  embeddedAt(threadId: string): number | null {
    this.ensureLoaded();
    return this.embeddedTimes.get(threadId) ?? null;
  }

  /** Stored signals for `threadId`, or `null` if not yet extracted. */
  signalsFor(threadId: string): StoredThreadSignals | null {
    this.ensureLoaded();
    return this.signalCache.get(threadId) ?? null;
  }

  /** All stored signals by `threadId`. */
  allSignals(): ReadonlyMap<string, StoredThreadSignals> {
    this.ensureLoaded();
    return this.signalCache;
  }

  /** Thread IDs whose cached prompts explicitly reference `targetThreadId`. */
  referrersOf(targetThreadId: string): ReadonlySet<string> {
    this.ensureLoaded();
    return this.mentionedBy.get(targetThreadId) ?? new Set();
  }

  /** Raw unit-normalized vectors by `threadId`. */
  rawVectors(): ReadonlyMap<string, Float32Array> {
    this.ensureLoaded();
    return this.raw;
  }

  /** Corpus-mean-centered unit-normalized vectors by `threadId`. */
  centeredVectors(): ReadonlyMap<string, Float32Array> {
    this.ensureLoaded();
    if (!this.centeredCache) {
      this.centeredCache = computeCenteredVectors(this.raw, this.dimensions);
    }
    return this.centeredCache;
  }

  /** Saves or updates one thread's embedding vector (preserving existing signals unless provided). */
  upsert(entry: {
    readonly threadId: string;
    readonly contentHash: string;
    readonly vector: ArrayLike<number>;
    readonly embeddedAt: number;
    readonly signals?: StoredThreadSignals | null;
  }): void {
    this.ensureLoaded();
    const normalized = normalizeVector(entry.vector);
    if (normalized.length !== this.dimensions) {
      throw new Error(
        `Embedding vector length ${normalized.length} does not match expected ${this.dimensions}.`,
      );
    }
    const existingSignals = this.signalCache.get(entry.threadId) ?? null;
    const signals =
      entry.signals !== undefined ? entry.signals : existingSignals;
    this.db
      .prepare(
        `INSERT INTO ws_thread_embedding (
           thread_id, model, dimensions, content_hash, vector,
           files_json, mentions_json, signals_revision, embedded_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET
           model = excluded.model,
           dimensions = excluded.dimensions,
           content_hash = excluded.content_hash,
           vector = excluded.vector,
           files_json = excluded.files_json,
           mentions_json = excluded.mentions_json,
           signals_revision = excluded.signals_revision,
           embedded_at = excluded.embedded_at`,
      )
      .run(
        entry.threadId,
        this.model,
        this.dimensions,
        entry.contentHash,
        vectorToBlob(normalized),
        signals ? JSON.stringify(signals.files) : null,
        signals ? JSON.stringify(signals.mentions) : null,
        signals ? signals.revision : null,
        entry.embeddedAt,
      );
    this.raw.set(entry.threadId, normalized);
    this.hashes.set(entry.threadId, entry.contentHash);
    this.embeddedTimes.set(entry.threadId, entry.embeddedAt);
    this.indexMentions(
      entry.threadId,
      existingSignals?.mentions,
      signals?.mentions,
    );
    if (signals) this.signalCache.set(entry.threadId, signals);
    else this.signalCache.delete(entry.threadId);
    this.centeredCache = null;
  }

  /** Persists extracted edited file paths and `@thread:` mentions for an already-embedded thread. */
  updateSignals(threadId: string, signals: StoredThreadSignals): void {
    this.ensureLoaded();
    if (!this.raw.has(threadId)) return;
    const prev = this.signalCache.get(threadId);
    this.db
      .prepare(
        `UPDATE ws_thread_embedding
         SET files_json = ?, mentions_json = ?, signals_revision = ?
         WHERE thread_id = ? AND model = ? AND dimensions = ?`,
      )
      .run(
        JSON.stringify(signals.files),
        JSON.stringify(signals.mentions),
        signals.revision,
        threadId,
        this.model,
        this.dimensions,
      );
    this.indexMentions(threadId, prev?.mentions, signals.mentions);
    this.signalCache.set(threadId, signals);
  }

  /** Removes a deleted thread's stored embedding and signals. */
  forget(threadId: string): void {
    this.db
      .prepare("DELETE FROM ws_thread_embedding WHERE thread_id = ?")
      .run(threadId);
    if (!this.loaded) return;
    const prev = this.signalCache.get(threadId);
    this.indexMentions(threadId, prev?.mentions, undefined);
    const deleted = this.raw.delete(threadId);
    this.hashes.delete(threadId);
    this.embeddedTimes.delete(threadId);
    this.signalCache.delete(threadId);
    if (deleted) this.centeredCache = null;
  }
}
