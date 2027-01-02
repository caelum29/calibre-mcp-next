// The Book text and the Figure inventory of a batch read, a Book of an Index build or of a page (ADR-0060): what it
// stores is cold, so a cache without room gives it up before anything that was read, and its limits are the batch's.
import { describe, expect, it } from "vitest";
import { createBookTextSource } from "../../src/app/book-text.js";
import { createFigureInventorySource } from "../../src/app/figure-inventory.js";
import type { TextCacheUse } from "../../src/app/ports/storage.js";
import type { BookTextRead } from "../../src/domain/book-text/read-limits.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeFigureSourceReader } from "../fakes/fake-figure-source-reader.js";
import { FakeOutlineSourceReader } from "../fakes/fake-outline-source-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { stamped } from "../fakes/text-identity.js";
import { PAGE_OF_PROSE } from "../fixtures/books/text.js";

const shelf = aLibrary({ id: "Shelf" });
const TIMEOUT = { code: "conversion_timeout", retryable: true, format: "pdf", seconds: 20 } as const;
const BUILD: BookTextRead = { kind: "build", conversionMs: 600_000 };
const PAGE: BookTextRead = { kind: "page", endsAt: 1_040_000 };

/** Both sources over one PDF and a cache that notes how each entry is used. */
function setup() {
  const book = aBook(stamped("PDF"));
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [book] },
    files: { [formatFileKey(shelf.id, book.id, "pdf")]: new TextEncoder().encode(PAGE_OF_PROSE) },
  });
  const held = new InMemoryTextCache();
  const uses: [string, boolean][] = [];
  const note = (call: string, use: TextCacheUse | undefined) => uses.push([call, use?.cold === true]);
  const cache: Pick<InMemoryTextCache, "get" | "put"> = {
    get: (key, use) => (note("get", use), held.get(key, use)),
    put: (key, entry, use) => (note("put", use), held.put(key, entry, use)),
  };
  const figures = new FakeFigureSourceReader();
  const clock = new ManualClock();
  const reader = new FakeOutlineSourceReader();
  const texts = createBookTextSource({ clock, server, extractor: new FakeTextExtractor(), reader, figures, cache });
  const inventories = createFigureInventorySource({ clock, texts, server, figures, cache });
  // the first read of the Figures fails, so that the inventory is read and stored apart from the text
  const read = (kind?: BookTextRead) => {
    figures.failNextWith(TIMEOUT);
    return inventories.figures({ libraryId: shelf.id, bookId: book.id, read: kind });
  };
  return { server, uses, read };
}

/** When each download of a read of `kind` must end: the one for the text and the one for the Figures. */
const ends = async (kind: BookTextRead) => {
  const { server, read } = setup();
  await read(kind);
  return server.downloadLimits.map(({ endsAt }) => endsAt);
};

describe("a batch read", () => {
  it.each([
    ["a build", BUILD],
    ["a page", PAGE],
  ])("uses the cache cold for %s, its text and its Figures", async (_what, kind) => {
    const { uses, read } = setup();
    await expect(read(kind)).resolves.toMatchObject({ ok: true });
    expect(uses).toEqual([
      ["get", true],
      ["put", true],
      ["get", true],
      ["put", true],
    ]);
  });

  it("is not what a tool call makes", async () => {
    const { uses, read } = setup();
    await read();
    await read({ kind: "call" });
    expect(uses.some(([, cold]) => cold)).toBe(false);
  });

  it("gives the second download, for the Figures, the limit of its kind too", async () => {
    expect(await ends(BUILD)).toEqual([undefined, undefined]);
    expect(await ends(PAGE)).toEqual([1_040_000, 1_040_000]);
    expect(await ends({ kind: "call" })).toEqual([1_045_000, 1_045_000]);
  });
});
