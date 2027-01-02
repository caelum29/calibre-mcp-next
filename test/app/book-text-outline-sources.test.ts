// Use-case seam (#126, ADR-0023): the Book text use-case reads a PDF's or EPUB's Outline sources
// once, at conversion, from the file it already downloaded, and caches them with the text. Over
// FakeContentServer, FakeTextExtractor, FakeOutlineSourceReader and the in-memory TextCache.
import { describe, expect, it } from "vitest";
import { createBookTextSource } from "../../src/app/book-text.js";
import type { Book } from "../../src/domain/book/book.js";
import type { OutlineSources } from "../../src/domain/outline/outline-sources.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer, formatFileKey } from "../fakes/fake-content-server.js";
import { FakeFigureSourceReader } from "../fakes/fake-figure-source-reader.js";
import { FakeOutlineSourceReader } from "../fakes/fake-outline-source-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { madeFrom, SOME_STAMP, stamped } from "../fakes/text-identity.js";
import { ManualClock } from "../fakes/manual-clock.js";
import { PAGE_OF_PROSE } from "../fixtures/books/text.js";

const shelf = aLibrary({ id: "Shelf" });
const pdfOutline = [
  { title: "Arrival", page: 1, level: 1 },
  { title: "Departure", page: 2, level: 1 },
];
const epubToc = {
  entries: [{ title: "Opening", level: 1, href: "OEBPS/ch1.xhtml" }],
  anchors: [{ href: "OEBPS/ch1.xhtml", start: 0 }],
};

function setup(book: Book, raw: string, byFormat: Record<string, OutlineSources> = {}) {
  const files = Object.fromEntries(
    book.formats.map((f) => [formatFileKey(shelf.id, book.id, f), new TextEncoder().encode(raw)]),
  );
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [book] },
    files,
  });
  const extractor = new FakeTextExtractor();
  const reader = new FakeOutlineSourceReader(byFormat);
  const cache = new InMemoryTextCache();
  const source = createBookTextSource({
    clock: new ManualClock(),
    server,
    figures: new FakeFigureSourceReader(),
    extractor,
    reader,
    cache,
  });
  const request = { libraryId: shelf.id, bookId: book.id };
  const stored = (format: string) => cache.get({ ...request, format, madeFrom: SOME_STAMP });
  return { server, extractor, reader, source, request, stored };
}

describe("BookTextSource, Outline sources", () => {
  it("reads a PDF's outline from the one downloaded file and the normalised text, and caches it", async () => {
    const book = aBook(stamped("PDF"));
    const { server, reader, source, request, stored } = setup(book, `ﬁrst page ${PAGE_OF_PROSE}\fsecond page`, {
      pdf: { pdfOutline },
    });
    const result = await source.bookText(request);
    expect(result).toEqual({
      ok: true,
      value: {
        format: "pdf",
        text: `first page ${PAGE_OF_PROSE}\fsecond page`,
        outlineSources: { pdfOutline },
        ...madeFrom("pdftotext", SOME_STAMP),
      },
    });
    expect(server.downloads).toEqual([formatFileKey(shelf.id, book.id, "pdf")]);
    expect(reader.reads.map((r) => [r.file.format, new TextDecoder().decode(r.file.bytes), r.text])).toEqual([
      ["pdf", `ﬁrst page ${PAGE_OF_PROSE}\fsecond page`, `first page ${PAGE_OF_PROSE}\fsecond page`],
    ]);
    expect((await stored("pdf"))?.outlineSources).toEqual({ pdfOutline });
  });

  it("serves the second request from the cache: no download, conversion or read again", async () => {
    const book = aBook(stamped("PDF"));
    const { server, extractor, reader, source, request } = setup(book, PAGE_OF_PROSE, { pdf: { pdfOutline } });
    await source.bookText(request);
    const second = await source.bookText(request);
    expect(second).toEqual({
      ok: true,
      value: { format: "pdf", text: PAGE_OF_PROSE, outlineSources: { pdfOutline }, ...madeFrom("pdftotext") },
    });
    expect([server.downloads.length, extractor.calls.length, reader.reads.length]).toEqual([1, 1, 1]);
  });

  it("stores and returns an EPUB's table of contents", async () => {
    const book = aBook(stamped("EPUB"));
    const { source, request, stored } = setup(book, "# Opening\n\nText.", { epub: { epubToc } });
    const result = await source.bookText(request);
    expect(result.ok && result.value.outlineSources).toEqual({ epubToc });
    expect((await stored("epub"))?.outlineSources).toEqual({ epubToc });
  });

  it.each(["TXT", "MOBI"])("never reads a %s for Outline sources: it carries none", async (format) => {
    const book = aBook(stamped(format));
    const { reader, source, request } = setup(book, "Chapter 1\nText.", { [format.toLowerCase()]: { pdfOutline } });
    const result = await source.bookText(request);
    expect([result.ok && result.value.outlineSources, reader.reads]).toEqual([{}, []]);
  });

  it("caches a file with no Outline sources as such and does not read it again", async () => {
    const book = aBook(stamped("PDF"));
    const { reader, source, request, stored } = setup(book, PAGE_OF_PROSE);
    await source.bookText(request);
    const second = await source.bookText(request);
    expect(second).toEqual({
      ok: true,
      value: { format: "pdf", text: PAGE_OF_PROSE, outlineSources: {}, ...madeFrom("pdftotext") },
    });
    expect([(await stored("pdf"))?.outlineSources, reader.reads.length]).toEqual([{}, 1]);
  });

  it("does not read the sources of a file that converts to whitespace, and caches nothing", async () => {
    const book = aBook(stamped("PDF"));
    const { reader, source, request, stored } = setup(book, "\f \n\f", { pdf: { pdfOutline } });
    const result = await source.bookText(request);
    expect(result.ok ? "text" : result.error.code).toBe("no_text_layer");
    expect([reader.reads, await stored("pdf")]).toEqual([[], undefined]);
  });
});
