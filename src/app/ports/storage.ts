// Ports of the storage adapters (src/adapters/storage/): the Data directory and the Book text cache,
// everything this server persists between runs (ADR-0019).
import type { ConverterLabel } from "../../domain/book-text/converter-label.js";
import type { OffsetMap } from "../../domain/book-text/offset-map.js";
import type { OutlineSources } from "../../domain/outline/outline-sources.js";

/**
 * The directory for everything this server persists between runs (ADR-0019): the Book text cache
 * now, the server log and the Index later. Adapters write under it; use-cases never see a path.
 */
export interface DataDir {
  /** Absolute path; it may not exist yet, the first writer creates it. */
  root(): string;
}

/** DI token for {@link DataDir}. */
export const DATA_DIR = Symbol("DataDir");

/** What a cached Book text is keyed by: a changed Book (new `last_modified`) is a miss, never a stale hit. */
export interface TextCacheKey {
  libraryId: string;
  bookId: number;
  /** Lower case. */
  format: string;
  lastModified: string;
}

/**
 * A normalised Book text as the cache keeps it: with its Offset map, which only the cache needs,
 * the Outline sources read from the same file at conversion (ADR-0023) and how it was made (ADR-0070).
 */
export interface CachedText {
  format: string;
  text: string;
  offsetMap: OffsetMap;
  converter: ConverterLabel;
  outlineSources: OutlineSources;
  textFingerprint: string;
  textRulesVersion: number;
  converterVersion?: string | undefined;
}

/**
 * Book text that survives restarts (ADR-0019), evicted least recently used first above a total
 * size. Best effort: an unreadable entry is a miss, and a failed write loses nothing but time. An
 * entry written under another Text rules version is a miss (ADR-0070).
 */
export interface TextCache {
  get(key: TextCacheKey): Promise<CachedText | undefined>;
  put(key: TextCacheKey, entry: CachedText): Promise<void>;
}

/** DI token for {@link TextCache}. */
export const TEXT_CACHE = Symbol("TextCache");
