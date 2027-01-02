// Use-case seam (#869): the Book text of a TXT that is not UTF-8. Nothing unreadable is cached, and
// what an earlier server cached is made again. Over the real extractor with no converter installed.
import { describe, expect, it } from "vitest";
import { createLocalTextExtractor } from "../../src/adapters/converters/local-text-extractor.js";
import { createBookTextSource } from "../../src/app/book-text.js";
import { TEXT_RULES_VERSION } from "../../src/domain/book-text/text-identity.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeFigureSourceReader } from "../fakes/fake-figure-source-reader.js";
import { FakeOutlineSourceReader } from "../fakes/fake-outline-source-reader.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { SOME_IDENTITY, SOME_STAMP, stamped } from "../fakes/text-identity.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { RUSSIAN, utf16le, WINDOWS_1251 } from "../fixtures/legacy-txt.js";

const shelf = aLibrary({ id: "Shelf" });
const book = aBook(stamped("TXT"));
const key = { libraryId: shelf.id, bookId: book.id, format: "txt", madeFrom: SOME_STAMP };

function setup(bytes: Uint8Array) {
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [book] },
    files: { [formatFileKey(shelf.id, book.id, "TXT")]: bytes },
  });
  const cache = new InMemoryTextCache();
  const extractor = createLocalTextExtractor({ converters: {} });
  const source = createBookTextSource({
    clock: new ManualClock(),
    server,
    figures: new FakeFigureSourceReader(),
    extractor,
    reader: new FakeOutlineSourceReader(),
    cache,
  });
  return { cache, bookText: () => source.bookText({ libraryId: shelf.id, bookId: book.id }) };
}

describe("BookTextSource, a TXT that is not UTF-8", () => {
  it("is converter_missing without ebook-convert, and nothing is cached", async () => {
    const { cache, bookText } = setup(WINDOWS_1251);
    expect(await bookText()).toMatchObject({ ok: false, error: { code: "converter_missing" } });
    expect(await cache.get(key)).toBeUndefined();
  });

  it("is made again when the cached text is from the rules before this one", async () => {
    const { cache, bookText } = setup(utf16le(RUSSIAN.repeat(20)));
    await cache.put(key, {
      ...SOME_IDENTITY,
      textRulesVersion: 1,
      format: "txt",
      text: "garbage",
      offsetMap: { edits: [] },
      converter: "raw",
      outlineSources: {},
    });
    const made = await bookText();
    expect(made.ok && made.value.text).toContain("Маяк стоял на краю земли.");
    expect(TEXT_RULES_VERSION).toBeGreaterThan(1);
  });
});
