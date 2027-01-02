// Use-case seam (#20, ADR-0014): the Book text of one Format, over FakeContentServer, a fake
// TextExtractor, a fake OutlineSourceReader and the in-memory TextCache. Read 7 to Read 9 build on this through BookTextSource.
import { describe, expect, it } from "vitest";
import { createBookTextSource } from "../../src/app/book-text.js";
import type { Book } from "../../src/domain/book/book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { toRaw } from "../../src/domain/book-text/offset-map.js";
import { err } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { FakeFigureSourceReader } from "../fakes/fake-figure-source-reader.js";
import { FakeOutlineSourceReader } from "../fakes/fake-outline-source-reader.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { madeFrom, SOME_STAMP, stamped } from "../fakes/text-identity.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { PAGE_OF_PROSE } from "../fixtures/books/text.js";

const shelf = aLibrary({ id: "Shelf" });

function setup(books: Book[], files: Record<string, string> = {}) {
  const encoded = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, new TextEncoder().encode(v)]));
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: books },
    files: encoded,
  });
  const extractor = new FakeTextExtractor();
  const reader = new FakeOutlineSourceReader();
  const cache = new InMemoryTextCache();
  return {
    server,
    extractor,
    reader,
    cache,
    source: createBookTextSource({
      clock: new ManualClock(),
      server,
      figures: new FakeFigureSourceReader(),
      extractor,
      reader,
      cache,
    }),
  };
}

describe("BookTextSource", () => {
  it("uses the EPUB of a Book that has both EPUB and PDF", async () => {
    const book = aBook({ formats: ["PDF", "EPUB"] });
    const { source, extractor } = setup([book], { [formatFileKey(shelf.id, book.id, "EPUB")]: "Chapter one." });
    const result = await source.bookText({ libraryId: shelf.id, bookId: book.id });
    expect(result).toMatchObject({ ok: true, value: { format: "epub", text: "Chapter one." } });
    expect(extractor.calls.map((c) => c.format)).toEqual(["epub"]);
  });

  it("extracts a Book whose only Format is ODT", async () => {
    const book = aBook({ formats: ["ODT"] });
    const { source } = setup([book]);
    const result = await source.bookText({ libraryId: shelf.id, bookId: book.id });
    expect(result).toMatchObject({ ok: true, value: { format: "odt", text: `ODT of book ${book.id}` } });
  });

  it("uses a requested Format the Book has", async () => {
    const book = aBook({ formats: ["EPUB", "PDF"] });
    const { source, extractor } = setup([book]);
    await source.bookText({ libraryId: shelf.id, bookId: book.id, format: "pdf" });
    expect(extractor.calls.map((c) => c.format)).toEqual(["pdf"]);
  });

  it("refuses a Book with only a spreadsheet, without downloading it", async () => {
    const book = aBook({ formats: ["ODS", "ZIP"] });
    const { source, server } = setup([book]);
    const result = await source.bookText({ libraryId: shelf.id, bookId: book.id });
    expect(result).toEqual(err({ code: "no_extractable_format", retryable: false, formats: ["ODS", "ZIP"] }));
    expect(server.downloads).toEqual([]);
  });

  it("says when the Library has no Book with that id", async () => {
    const { source } = setup([]);
    const result = await source.bookText({ libraryId: shelf.id, bookId: 77 });
    expect(result).toEqual(err({ code: "book_not_found", id: "77", libraryId: shelf.id }));
  });

  it("normalises the text and caches an Offset map back to the converter's output", async () => {
    const book = aBook(stamped("PDF"));
    const raw = `ﬁnal soft­hyphen inter-\nnational. ${PAGE_OF_PROSE}`;
    const { source, cache } = setup([book], { [formatFileKey(shelf.id, book.id, "PDF")]: raw });
    const result = await source.bookText({ libraryId: shelf.id, bookId: book.id });
    const entry = await cache.get({
      libraryId: shelf.id,
      bookId: book.id,
      format: "pdf",
      madeFrom: SOME_STAMP,
    });
    if (!result.ok || !entry) throw new Error("expected Book text and its cache entry");
    const { text, offsetMap } = entry;
    const want = `final softhyphen international. ${PAGE_OF_PROSE}`;
    expect([result.value.text, text]).toEqual([want, want]);
    // "soft", "hyphen" and "national" in the Book text, back to where the raw text has them
    const positions = [text.indexOf("soft"), text.indexOf("hyphen"), text.indexOf("national")];
    expect(positions.map((p) => toRaw(offsetMap, p))).toEqual([
      raw.indexOf("soft"),
      raw.indexOf("hyphen"),
      raw.indexOf("national"),
    ]);
  });

  it("reads the same Book and Format from the cache the second time", async () => {
    const book = aBook(stamped("EPUB"));
    const { source, extractor, server } = setup([book]);
    await source.bookText({ libraryId: shelf.id, bookId: book.id });
    const second = await source.bookText({ libraryId: shelf.id, bookId: book.id });
    expect(second).toEqual({
      ok: true,
      value: {
        format: "epub",
        text: `EPUB of book ${book.id}`,
        outlineSources: {},
        ...madeFrom("ebook-convert", SOME_STAMP),
      },
    });
    expect([extractor.calls.length, server.downloads.length]).toEqual([1, 1]);
  });

  it("converts again after a Book without a Format stamp changed (a new last_modified)", async () => {
    const book = aBook({ formats: ["EPUB"], formatSizes: [] });
    const first = setup([book]);
    await first.source.bookText({ libraryId: shelf.id, bookId: book.id });
    const changed = setup([{ ...book, lastModified: "2026-11-26T10:00:00+00:00" }]);
    const source = createBookTextSource({
      clock: new ManualClock(),
      ...changed,
      figures: new FakeFigureSourceReader(),
      cache: first.cache,
    });
    await source.bookText({ libraryId: shelf.id, bookId: book.id });
    expect(changed.extractor.calls.length).toBe(1);
  });

  it("fails with no_text_layer when a PDF converts to whitespace, naming the missing OCR", async () => {
    const book = aBook({ formats: ["PDF"] });
    const { source } = setup([book], { [formatFileKey(shelf.id, book.id, "PDF")]: "\f \n\f" });
    const result = await source.bookText({ libraryId: shelf.id, bookId: book.id });
    expect(result).toEqual(
      err({
        code: "no_text_layer",
        retryable: false,
        format: "pdf",
        reason: "likely a scanned/image PDF (Calibre has no OCR)",
      }),
    );
  });

  it("fails with no_text_layer when a PDF converts to a cover title of 150 characters, and caches nothing (#307)", async () => {
    const book = aBook({ formats: ["PDF"] });
    const cover = "LIGHTHOUSE \f\n".repeat(15);
    const { source, extractor } = setup([book], { [formatFileKey(shelf.id, book.id, "PDF")]: cover });
    const first = await source.bookText({ libraryId: shelf.id, bookId: book.id });
    await source.bookText({ libraryId: shelf.id, bookId: book.id });
    expect([first, extractor.calls.length]).toEqual([
      err({
        code: "no_text_layer",
        retryable: false,
        format: "pdf",
        reason: "likely a scanned/image PDF (Calibre has no OCR)",
      }),
      2,
    ]);
  });

  it("passes on the converter's failure and caches nothing", async () => {
    const book = aBook({ formats: ["PDF"] });
    const { server, reader, cache } = setup([book]);
    const extractor = new FakeTextExtractor(() => err({ code: "file_encrypted", retryable: false, format: "pdf" }));
    const source = createBookTextSource({
      clock: new ManualClock(),
      server,
      figures: new FakeFigureSourceReader(),
      extractor,
      reader,
      cache,
    });
    const first = await source.bookText({ libraryId: shelf.id, bookId: book.id });
    await source.bookText({ libraryId: shelf.id, bookId: book.id });
    expect(first).toEqual(err({ code: "file_encrypted", retryable: false, format: "pdf" }));
    expect(extractor.calls.length).toBe(2);
  });

  it("gives a retryable timeout when the download times out", async () => {
    const book = aBook({ formats: ["EPUB"] });
    const { source, server, extractor } = setup([book]);
    const timeout: ContentServerError = { code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 };
    server.failDownloadWith(timeout);
    const result = await source.bookText({ libraryId: shelf.id, bookId: book.id });
    expect(result).toEqual(err(timeout));
    expect(extractor.calls).toEqual([]);
  });
});

describe("BookTextSource, a Format the Book does not have (#867)", () => {
  it("refuses it with the Book's Formats, and downloads nothing", async () => {
    const book = aBook({ formats: ["EPUB", "MOBI"] });
    const { source, server } = setup([book]);
    expect(await source.bookText({ libraryId: shelf.id, bookId: book.id, format: "Pdf" })).toEqual(
      err({ code: "format_not_found", bookId: book.id, format: "Pdf", formats: ["EPUB", "MOBI"] }),
    );
    expect(server.downloads).toEqual([]);
  });
});
