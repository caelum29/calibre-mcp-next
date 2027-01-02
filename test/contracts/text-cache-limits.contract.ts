// The TextCache size limit at its edge (PR #89 review): an entry bigger than the whole limit is not
// cached, and putting it never costs the entries already there. Run against the fake and the adapter.
import { describe, expect, it } from "vitest";
import type { CachedText, TextCacheKey } from "../../src/app/ports/storage.js";
import type { MakeTextCache } from "./text-cache.contract.js";
import { SOME_IDENTITY } from "../fakes/text-identity.js";

const key = (bookId: number): TextCacheKey => ({
  libraryId: "My Books",
  bookId,
  format: "epub",
  lastModified: "2026-11-01T09:00:00+00:00",
});

const entry = (text: string): CachedText => ({
  format: "epub",
  text,
  offsetMap: { edits: [] },
  converter: "ebook-convert",
  outlineSources: {},
  ...SOME_IDENTITY,
});

export function describeTextCacheLimits(name: string, make: MakeTextCache): void {
  describe(`TextCache size limit: ${name}`, () => {
    it("skips an entry larger than the limit and keeps the entries already cached", async () => {
      const cache = await make(3000);
      await cache.put(key(1), entry("a".repeat(1000)));
      await cache.put(key(2), entry("b".repeat(5000)));
      const kept = [(await cache.get(key(1)))?.text.length, await cache.get(key(2))];
      expect(kept).toEqual([1000, undefined]);
    });

    it("never evicts the entry just put, even when it is the oldest by clock", async () => {
      const cache = await make(2500);
      await cache.put(key(1), entry("a".repeat(1000)));
      await cache.put(key(2), entry("b".repeat(1000)));
      await cache.put(key(3), entry("c".repeat(2000)));
      expect((await cache.get(key(3)))?.text.length).toBe(2000);
    });
  });
}
