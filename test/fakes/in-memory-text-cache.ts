// In-memory TextCache with the adapter's contract (ADR-0019): the same key (Library ID, book id,
// Format, what the text was made from) and the same least-recently-used eviction by total size. The contract
// suite in test/contracts/text-cache.contract.ts runs against both.
import type { CachedText, TextCache, TextCacheKey, TextCacheUse } from "../../src/app/ports/storage.js";
import { madeFromKey } from "../../src/domain/book-text/format-stamp.js";
import { encodeOffsetMap } from "../../src/domain/book-text/offset-map.js";
import { TEXT_RULES_VERSION } from "../../src/domain/book-text/text-identity.js";
import { FIGURE_RULES_VERSION } from "../../src/domain/figures/book-figures.js";

const keyOf = (key: TextCacheKey): string =>
  JSON.stringify([key.libraryId, key.bookId, key.format, madeFromKey(key.madeFrom)]);

/** Bytes an entry costs: its text and its Offset map, as the adapter stores them. */
const sizeOf = (entry: CachedText): number =>
  new TextEncoder().encode(entry.text).length + encodeOffsetMap(entry.offsetMap).length;

export class InMemoryTextCache implements TextCache {
  // Map keeps insertion order: the first entry is the least recently used.
  readonly #entries = new Map<string, CachedText>();
  /** The entries only batch reads stored: they go before all others. */
  readonly #cold = new Set<string>();
  readonly #maxBytes: number;

  constructor(maxBytes = 2048 * 1024 * 1024) {
    this.#maxBytes = maxBytes;
  }

  get(key: TextCacheKey, { cold }: TextCacheUse = {}) {
    const id = keyOf(key);
    const entry = this.#entries.get(id);
    if (entry && !cold) {
      this.#cold.delete(id);
      this.#entries.delete(id);
      this.#entries.set(id, entry);
    }
    // like the adapter: a text another Text rules version made is a miss
    const current = entry?.textRulesVersion === TEXT_RULES_VERSION ? entry : undefined;
    // and an inventory of another Figure rules version is left out
    const figures = current?.figures?.rulesVersion === FIGURE_RULES_VERSION ? current.figures : undefined;
    return Promise.resolve(current && structuredClone({ ...current, figures }));
  }

  put(key: TextCacheKey, entry: CachedText, { cold }: TextCacheUse = {}) {
    // like the adapter: an entry bigger than the whole cache is not cached at all
    if (sizeOf(entry) > this.#maxBytes) return Promise.resolve();
    const id = keyOf(key);
    if (cold && !this.#entries.has(id)) this.#cold.add(id);
    if (!cold) {
      this.#cold.delete(id);
      this.#entries.delete(id);
    }
    // a cold put over an entry keeps its place, as it is no use of it
    this.#entries.set(id, structuredClone(entry));
    let total = [...this.#entries.values()].reduce((sum, e) => sum + sizeOf(e), 0);
    const byUse = [...this.#entries].toSorted(([a], [b]) => Number(this.#cold.has(b)) - Number(this.#cold.has(a)));
    for (const [oldest, e] of byUse) {
      if (total <= this.#maxBytes) break;
      if (oldest === id) continue;
      // like the adapter: a cold entry takes the place of other cold ones only
      if (cold && !this.#cold.has(oldest)) break;
      this.#entries.delete(oldest);
      this.#cold.delete(oldest);
      total -= sizeOf(e);
    }
    return Promise.resolve();
  }
}
