// Use-case seam (#915, ADR-0071): a cached Book text is served until its Format file changes. Calibre moves a Book's
// last_modified on every metadata edit, and the file's size and mtime (its Format stamp) only when the file changes.
import { describe, expect, it } from "vitest";
import { createBookTextSource } from "../../src/app/book-text.js";
import type { FormatSize } from "../../src/domain/book/book-files.js";
import type { Book } from "../../src/domain/book/book.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeFigureSourceReader } from "../fakes/fake-figure-source-reader.js";
import { FakeOutlineSourceReader } from "../fakes/fake-outline-source-reader.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { InMemoryTextCache } from "../fakes/in-memory-text-cache.js";
import { fromLastModified } from "../fakes/text-identity.js";
import { ManualClock } from "../fakes/manual-clock.js";

const shelf = aLibrary({ id: "Shelf" });
const MTIME = "2026-11-26T07:39:59.314797+00:00";
const EPUB: FormatSize = { format: "EPUB", size: 10, mtime: MTIME };

/** A source over one Book; `read` gives what its text was made from, `work` the downloads and conversions so far. */
function setup(book: Book, cache = new InMemoryTextCache()) {
  const server = new FakeContentServer({
    info: { libraries: [shelf], defaultLibraryId: shelf.id },
    books: { [shelf.id]: [book] },
  });
  const extractor = new FakeTextExtractor();
  const source = createBookTextSource({
    clock: new ManualClock(),
    server,
    figures: new FakeFigureSourceReader(),
    extractor,
    reader: new FakeOutlineSourceReader(),
    cache,
  });
  const read = async () => {
    const result = await source.bookText({ libraryId: shelf.id, bookId: book.id });
    if (!result.ok) throw new Error(result.error.code);
    return result.value.madeFrom;
  };
  return { server, cache, read, work: () => [server.downloads.length, extractor.calls.length] };
}

describe("BookTextSource, the Format stamp", () => {
  it("says which Format stamp the text was made from, converted and cached alike", async () => {
    const { read, work } = setup(aBook({ formatSizes: [EPUB] }));
    const stamp = { kind: "format_stamp", size: 10, mtime: MTIME };
    expect([await read(), await read(), work()]).toEqual([stamp, stamp, [1, 1]]);
  });

  it.each([
    ["tags", { tags: ["Classic"] }],
    ["title", { title: "Another title" }],
    ["authors", { authors: ["Another Author"] }],
  ])("downloads and converts nothing after an edit of the Book's %s", async (_label, changes) => {
    const book = aBook({ formatSizes: [EPUB] });
    const { server, read, work } = setup(book);
    await read();
    await server.setFields({ libraryId: shelf.id, bookId: book.id, changes });
    await read();
    const edited = await server.book(shelf.id, book.id);
    expect(edited.ok && edited.value?.lastModified).not.toBe(book.lastModified);
    expect(work()).toEqual([1, 1]);
  });

  it.each([
    ["size", { ...EPUB, size: 11 }],
    ["mtime", { ...EPUB, mtime: "2026-11-26T10:00:00.000001+00:00" }],
  ])("converts again when the Format's %s changed, though the last_modified did not", async (_label, file) => {
    const book = aBook({ formatSizes: [EPUB] });
    const first = setup(book);
    await first.read();
    const changed = setup({ ...book, formatSizes: [file] }, first.cache);
    expect([await changed.read(), changed.work()]).toEqual([
      { kind: "format_stamp", size: file.size, mtime: file.mtime },
      [1, 1],
    ]);
  });

  it("converts again after the Format was uploaded again", async () => {
    const book = aBook({ formats: ["EPUB"] });
    const { server, read, work } = setup(book);
    await read();
    const bytes = new TextEncoder().encode(`EPUB of book ${book.id}`);
    await server.addFormat({ libraryId: shelf.id, bookId: book.id, format: "EPUB", bytes });
    await read();
    expect(work()).toEqual([2, 2]);
  });

  it("names the last_modified for a Format Calibre gives no mtime for", async () => {
    const book = aBook({ formatSizes: [{ format: "EPUB", size: 10 }] });
    expect(await setup(book).read()).toEqual(fromLastModified(book.lastModified));
  });
});
