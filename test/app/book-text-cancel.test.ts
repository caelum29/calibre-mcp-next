// Use-case seam (#151): a cancelled tool call stops its own conversion. The request's signal reaches
// both converter ports, and an Outline read that was aborted fails the whole call and caches
// nothing, so the next call converts and reads again. Over the in-memory fakes. The Book text the
// cache keeps is the whole file: the use-case never bounds its extraction (#233).
import { describe, expect, it } from "vitest";
import { createBookTextSource } from "../../src/app/book-text.js";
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
const pdfOutline = [{ title: "Arrival", page: 1, level: 1 }];

function setup() {
  const book = aBook(stamped("PDF"));
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [book] },
    files: { [formatFileKey(shelf.id, book.id, "pdf")]: new TextEncoder().encode(PAGE_OF_PROSE) },
  });
  const extractor = new FakeTextExtractor();
  const reader = new FakeOutlineSourceReader({ pdf: { pdfOutline } });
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
  const stored = () => cache.get({ ...request, format: "pdf", madeFrom: SOME_STAMP });
  return { extractor, reader, source, request, stored };
}

describe("BookTextSource, the whole file (#233)", () => {
  it("asks the extractor for the whole file, never a bounded part", async () => {
    const { extractor, source, request } = setup();
    await source.bookText(request);
    expect(extractor.bounds).toEqual([undefined]);
  });
});

describe("BookTextSource, a call's signal", () => {
  it("hands the request's signal to the extractor", async () => {
    const { extractor, source, request } = setup();
    const signal = new AbortController().signal;
    await source.bookText({ ...request, signal });
    expect(extractor.signals[0]).toBe(signal);
  });

  it("hands the request's signal to the Outline source reader", async () => {
    const { reader, source, request } = setup();
    const signal = new AbortController().signal;
    await source.bookText({ ...request, signal });
    expect(reader.reads[0]?.signal).toBe(signal);
  });

  it("fails the whole call with conversion_aborted when the Outline read was aborted", async () => {
    const { reader, source, request } = setup();
    reader.abortNext();
    const result = await source.bookText(request);
    expect(result).toEqual({ ok: false, error: { code: "conversion_aborted", retryable: true, format: "pdf" } });
  });

  it("caches nothing when the Outline read was aborted, though the text converted", async () => {
    const { reader, source, request, stored } = setup();
    reader.abortNext();
    await source.bookText(request);
    expect(await stored()).toBeUndefined();
  });

  it("converts and reads the Outline again on the call after an aborted read", async () => {
    const { extractor, reader, source, request } = setup();
    reader.abortNext();
    await source.bookText(request);
    const second = await source.bookText(request);
    expect(second).toEqual({
      ok: true,
      value: { format: "pdf", text: PAGE_OF_PROSE, outlineSources: { pdfOutline }, ...madeFrom("pdftotext") },
    });
    expect([extractor.calls.length, reader.reads.length]).toEqual([2, 2]);
  });
});
