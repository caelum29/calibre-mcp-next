// What the TextCache keeps of a batch read (ADR-0060): an Index build stores the texts it converts, and they go before
// any text that a person or an agent read. Run against the fake and the adapter.
import { describe, expect, it } from "vitest";
import type { CachedText, TextCache, TextCacheKey } from "../../src/app/ports/storage.js";
import { SOME_IDENTITY, SOME_STAMP } from "../fakes/text-identity.js";
import type { MakeTextCache } from "./text-cache.contract.js";

const key = (bookId: number): TextCacheKey => ({
  libraryId: "My Books",
  bookId,
  format: "epub",
  madeFrom: SOME_STAMP,
});

/** Texts of a thousand characters, of which a cache of LIMIT bytes holds two. */
const LIMIT = 2500;
const entry = (text = "a"): CachedText => ({
  format: "epub",
  text: text.repeat(1000),
  offsetMap: { edits: [] },
  converter: "ebook-convert",
  outlineSources: {},
  ...SOME_IDENTITY,
});
const COLD = { cold: true };

/** Which of these Books are cached, asked without using any. */
async function held(cache: TextCache, ids: number[]): Promise<number[]> {
  const entries = await Promise.all(ids.map((id) => cache.get(key(id), COLD)));
  return ids.filter((_, i) => entries[i] !== undefined);
}

export function describeColdTextCache(name: string, make: MakeTextCache): void {
  describe(`TextCache cold entries: ${name}`, () => {
    it("evicts a cold entry before an older one that was read", async () => {
      const cache = await make(LIMIT);
      await cache.put(key(1), entry());
      await cache.put(key(2), entry(), COLD);
      await cache.put(key(3), entry());
      expect(await held(cache, [1, 2, 3])).toEqual([1, 3]);
    });

    it("evicts the oldest of the cold entries first", async () => {
      const cache = await make(LIMIT);
      for (const id of [1, 2, 3]) await cache.put(key(id), entry(), COLD);
      expect(await held(cache, [1, 2, 3])).toEqual([2, 3]);
    });

    it("keeps one cold entry over its limit, and never evicts one that was read for it", async () => {
      const cache = await make(LIMIT);
      await cache.put(key(1), entry());
      await cache.put(key(2), entry());
      await cache.put(key(3), entry(), COLD);
      expect(await held(cache, [1, 2, 3])).toEqual([1, 2, 3]);
      await cache.put(key(4), entry(), COLD);
      expect(await held(cache, [1, 2, 3, 4])).toEqual([1, 2, 4]);
      await cache.put(key(5), entry());
      expect(await held(cache, [1, 2, 3, 4, 5])).toEqual([2, 5]);
    });

    it("counts a cold read as no use", async () => {
      const cache = await make(LIMIT);
      await cache.put(key(1), entry());
      await cache.put(key(2), entry());
      await cache.get(key(1), COLD);
      await cache.put(key(3), entry());
      expect(await held(cache, [1, 2, 3])).toEqual([2, 3]);
    });

    it("keeps a cold entry like any other once it was read", async () => {
      const cache = await make(LIMIT);
      await cache.put(key(1), entry(), COLD);
      await cache.get(key(1));
      await cache.put(key(2), entry(), COLD);
      await cache.put(key(3), entry(), COLD);
      expect(await held(cache, [1, 2, 3])).toEqual([1, 3]);
    });

    it("leaves an entry that was read as it is when a batch read stores it again", async () => {
      const cache = await make(LIMIT);
      await cache.put(key(1), entry());
      await cache.put(key(2), entry());
      await cache.put(key(1), entry("b"), COLD);
      await cache.put(key(3), entry(), COLD);
      expect(await held(cache, [1, 2, 3])).toEqual([1, 2, 3]);
      expect((await cache.get(key(1)))?.text).toBe(entry("b").text);
    });
  });
}
