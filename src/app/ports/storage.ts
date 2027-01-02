// Ports of the storage adapters (src/adapters/storage/): the Data directory and the Book text cache,
// everything this server persists between runs (ADR-0019).
import type { MadeFrom } from "../../domain/book-text/format-stamp.js";
import type { OffsetMap } from "../../domain/book-text/offset-map.js";
import type { TextIdentity } from "../../domain/book-text/text-identity.js";
import type { BookFigures } from "../../domain/figures/book-figures.js";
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

/** What a cached Book text is keyed by: a changed Format file is a miss, a metadata edit is not (ADR-0071). */
export interface TextCacheKey {
  libraryId: string;
  bookId: number;
  /** Lower case. */
  format: string;
  madeFrom: MadeFrom;
}

/**
 * A normalised Book text as the cache keeps it: with its Offset map, which only the cache needs,
 * the Outline sources read from the same file at conversion (ADR-0023) and how it was made (ADR-0070).
 */
export interface CachedText extends TextIdentity {
  format: string;
  text: string;
  offsetMap: OffsetMap;
  outlineSources: OutlineSources;
  /** The Figure inventory read from the same file; undefined when the Format has none or it was not read. */
  figures?: BookFigures | undefined;
}

/** How an entry is used: `cold` by a batch read, such as an Index build (ADR-0060), which counts as no use. */
export interface TextCacheUse {
  cold?: boolean | undefined;
}

/**
 * Book text that survives restarts (ADR-0019), evicted least recently used first above a total
 * size. What only batch reads stored goes before everything else, and evicts nothing but its like: the newest of
 * it stays, also over that size, since the same batch read asks for it again. Best effort: an unreadable entry
 * is a miss, and a failed write loses nothing but time. An entry written under another Text rules version is a miss (ADR-0070), and one whose Figure inventory was
 * made under another Figure rules version comes back without it (ADR-0066).
 */
export interface TextCache {
  get(key: TextCacheKey, use?: TextCacheUse): Promise<CachedText | undefined>;
  put(key: TextCacheKey, entry: CachedText, use?: TextCacheUse): Promise<void>;
}

/** DI token for {@link TextCache}. */
export const TEXT_CACHE = Symbol("TextCache");
