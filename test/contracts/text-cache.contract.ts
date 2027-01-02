// What the TextCache port promises (ADR-0019), stated once and run against the in-memory fake and
// the file adapter: the key is Library ID, book id, Format and last_modified, an entry comes back
// whole with its Outline sources (ADR-0023), and the least recently used entries go first when the
// total size passes the limit.
import { describe, expect, it } from "vitest";
import type { CachedText, TextCache, TextCacheKey } from "../../src/app/ports/storage.js";
import { TEXT_RULES_VERSION } from "../../src/domain/book-text/text-identity.js";
import type { OutlineSources } from "../../src/domain/outline/outline-sources.js";
import { SOME_IDENTITY } from "../fakes/text-identity.js";

/** Makes an empty cache that holds at most `maxBytes`. */
export type MakeTextCache = (maxBytes: number) => Promise<TextCache>;

const key = (over: Partial<TextCacheKey> = {}): TextCacheKey => ({
  libraryId: "My Books",
  bookId: 7,
  format: "epub",
  lastModified: "2026-11-01T09:00:00+00:00",
  ...over,
});

const entry = (text: string, outlineSources: OutlineSources = {}): CachedText => ({
  format: "epub",
  text,
  offsetMap: { edits: [{ inStart: 0, inEnd: 1, outStart: 0, outEnd: 2 }] },
  converter: "ebook-convert",
  outlineSources,
  ...SOME_IDENTITY,
});

// what a reader gives: a PDF outline, an EPUB table of contents anchored in the text, or nothing
const OUTLINE_SOURCES: [string, OutlineSources][] = [
  [
    "a PDF outline",
    {
      pdfOutline: [
        { title: "Маяк", page: 2, level: 1 },
        { title: "Part A", page: 2, level: 2 },
      ],
    },
  ],
  [
    "an EPUB table of contents",
    {
      epubToc: {
        entries: [{ title: "Opening", level: 1, href: "OEBPS/ch1.xhtml", fragment: "start" }],
        anchors: [{ href: "OEBPS/ch1.xhtml", start: 0 }],
      },
    },
  ],
  ["no Outline sources", {}],
];

export function describeTextCacheContract(name: string, make: MakeTextCache): void {
  describe(`TextCache contract: ${name}`, () => {
    it("gives back what was put, Offset map included", async () => {
      const cache = await make(1_000_000);
      await cache.put(key(), entry("ﬁ Маяк"));
      expect(await cache.get(key())).toEqual(entry("ﬁ Маяк"));
    });

    it.each(OUTLINE_SOURCES)("gives back an entry with %s", async (_label, sources) => {
      const cache = await make(1_000_000);
      await cache.put(key(), entry("Chapter one.", sources));
      expect((await cache.get(key()))?.outlineSources).toEqual(sources);
    });

    it("gives back the Text fingerprint, the Text rules version and the converter's version", async () => {
      const cache = await make(1_000_000);
      const made = { ...entry("Chapter one."), textFingerprint: "ab".repeat(32), converterVersion: "9.22.0" };
      await cache.put(key(), made);
      expect(await cache.get(key())).toEqual(made);
    });

    it.each([
      ["older", TEXT_RULES_VERSION - 1],
      ["newer", TEXT_RULES_VERSION + 1],
    ])("misses an entry written under an %s Text rules version", async (_label, textRulesVersion) => {
      const cache = await make(1_000_000);
      await cache.put(key(), { ...entry("Chapter one."), textRulesVersion });
      expect(await cache.get(key())).toBeUndefined();
    });

    it("misses a key never put", async () => {
      expect(await (await make(1_000_000)).get(key())).toBeUndefined();
    });

    it.each([
      ["a new last_modified", { lastModified: "2026-11-02T09:00:00+00:00" }],
      ["another Format", { format: "pdf" }],
      ["another Book", { bookId: 8 }],
      ["another Library", { libraryId: "Other" }],
    ])("misses %s", async (_label, change) => {
      const cache = await make(1_000_000);
      await cache.put(key(), entry("text"));
      expect(await cache.get(key(change))).toBeUndefined();
    });

    it("replaces the entry put again under the same key", async () => {
      const cache = await make(1_000_000);
      await cache.put(key(), entry("old"));
      await cache.put(key(), entry("new"));
      expect((await cache.get(key()))?.text).toBe("new");
    });

    it("evicts the least recently used entry when the total passes the limit", async () => {
      // three 1000-character texts against a 2500-byte limit: one must go
      const cache = await make(2500);
      const [a, b, c] = [key({ bookId: 1 }), key({ bookId: 2 }), key({ bookId: 3 })];
      await cache.put(a, entry("a".repeat(1000)));
      await cache.put(b, entry("b".repeat(1000)));
      await cache.get(a); // a is now more recent than b
      await cache.put(c, entry("c".repeat(1000)));
      const kept = await Promise.all([a, b, c].map(async (k) => (await cache.get(k)) !== undefined));
      expect(kept).toEqual([true, false, true]);
    });
  });
}
