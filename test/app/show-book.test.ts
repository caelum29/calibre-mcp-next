// Use-case seam (#713, ADR-0051): calibre_show_book's place. The PDF's page count comes from the page
// breaks of its Book text (pdftotext ends every page with `\f`, the last one too); a page outside it is
// refused; without the Book text the page still opens with the count unknown; the Reader's Handle names
// the Library, the Book, the Format and the file's version.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { showBook } from "../../src/app/show-book.js";
import type { Signer } from "../../src/app/ports/runtime.js";
import { readReaderHandle } from "../../src/domain/widget/reader-handle.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource, type FakeTexts } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

// Three pages as pdftotext writes them: "One" [0, 3), "Two two" [4, 11), "Three" [12, 17), each ending in \f.
const THREE_PAGES = "One\fTwo two\fThree\f";

function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: {
      [myBooks.id]: [
        aBook({ id: 42, title: "Fluent Python", authors: ["Luciano Ramalho"], formats: ["EPUB", "PDF"] }),
        aBook({ id: 7, formats: ["EPUB", "MOBI"] }),
      ],
    },
    files: { "My_Books/42/PDF": new TextEncoder().encode("%PDF-1.7 the file") },
  });
}

function over(texts: FakeTexts = { "My_Books/42": { pdf: THREE_PAGES } }, signer: Signer = new FakeSigner()) {
  const server = shelf();
  const source = new FakeBookTextSource(texts);
  return { ports: { server, libraries: createLibraryResolver({ server }), texts: source, signer }, server, source };
}

describe("showBook", () => {
  it("opens page 2 of a three-page PDF with the page's span in its Book text", async () => {
    const { ports } = over();
    const shown = await showBook(ports, { bookId: 42, page: 2 });
    expect(shown).toMatchObject({
      ok: true,
      value: {
        libraryId: "My_Books",
        book: { id: 42, title: "Fluent Python", authors: ["Luciano Ramalho"] },
        format: "PDF",
        page: 2,
        pages: { count: 3, span: { start: 4, end: 11 } },
      },
    });
  });

  it("opens page 1 when no page is asked for", async () => {
    const { ports } = over();
    const shown = await showBook(ports, { bookId: 42 });
    expect(shown).toMatchObject({ ok: true, value: { page: 1, pages: { count: 3, span: { start: 0, end: 3 } } } });
  });

  it("opens the last page, whose span ends at its page break", async () => {
    const { ports } = over();
    const shown = await showBook(ports, { bookId: 42, page: 3 });
    expect(shown).toMatchObject({ ok: true, value: { pages: { count: 3, span: { start: 12, end: 17 } } } });
  });

  it("counts the last page of a text that does not end in a page break", async () => {
    const { ports } = over({ "My_Books/42": { pdf: "One\fTwo two" } });
    const shown = await showBook(ports, { bookId: 42, page: 2 });
    expect(shown).toMatchObject({ ok: true, value: { pages: { count: 2, span: { start: 4, end: 11 } } } });
  });

  it("counts the pages of the PDF's text, not of another Format's", async () => {
    const { ports } = over({ "My_Books/42": { epub: "No page breaks in the EPUB", pdf: THREE_PAGES } });
    const shown = await showBook(ports, { bookId: 42, page: 3 });
    expect(shown).toMatchObject({ ok: true, value: { pages: { count: 3 } } });
  });

  it("refuses a page past the last one, saying the page count", async () => {
    const { ports } = over();
    const shown = await showBook(ports, { bookId: 42, page: 4 });
    expect(shown).toEqual({
      ok: false,
      error: { code: "invalid_position", page: 4, pageCount: 3, libraryId: "My_Books" },
    });
  });

  it("refuses page 0", async () => {
    const { ports } = over();
    const shown = await showBook(ports, { bookId: 42, page: 0 });
    expect(shown).toMatchObject({ ok: false, error: { code: "invalid_position", page: 0, pageCount: 3 } });
  });

  it("opens at the page asked for with the page count unknown when the PDF has no text layer", async () => {
    const { ports, source } = over();
    source.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" });
    const shown = await showBook(ports, { bookId: 42, page: 250 });
    expect(shown).toMatchObject({ ok: true, value: { page: 250, pages: null } });
  });

  it("refuses page 0 when the page count is unknown too", async () => {
    const { ports, source } = over();
    source.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" });
    const shown = await showBook(ports, { bookId: 42, page: 0 });
    expect(shown).toMatchObject({ ok: false, error: { code: "invalid_position", page: 0, pageCount: null } });
  });

  it("refuses a Book without a PDF, naming its Formats, and reads no text", async () => {
    const { ports, source } = over();
    const shown = await showBook(ports, { bookId: 7 });
    expect(shown).toEqual({
      ok: false,
      error: { code: "format_not_found", bookId: 7, formats: ["EPUB", "MOBI"], libraryId: "My_Books" },
    });
    expect(source.requests).toEqual([]);
  });

  it("answers an id no Book has with book_not_found", async () => {
    const { ports } = over();
    const shown = await showBook(ports, { bookId: 404 });
    expect(shown).toEqual({ ok: false, error: { code: "book_not_found", id: "404", libraryId: "My_Books" } });
  });

  it("issues a Reader's Handle naming the Library, the Book, the PDF and the served file's version", async () => {
    const signer = new FakeSigner();
    const { ports, server } = over(undefined, signer);
    const shown = await showBook(ports, { bookId: 42, page: 2 });
    const served = await server.formatRange(
      { libraryId: "My_Books", bookId: 42, format: "PDF" },
      { start: 0, length: 1 },
    );
    if (!shown.ok || !shown.value.handle.ok || !served.ok) throw new Error("expected a shown Book and a served range");
    expect(readReaderHandle(signer, shown.value.handle.value)).toEqual({
      ok: true,
      value: { libraryId: "My_Books", bookId: 42, format: "PDF", version: served.value.version },
    });
  });

  it("still opens the Book when the Signer cannot sign, without a Handle", async () => {
    const broken: Signer = {
      sign: () => {
        throw new Error("no key in the Data directory");
      },
      verify: () => false,
    };
    const { ports } = over(undefined, broken);
    const shown = await showBook(ports, { bookId: 42, page: 2 });
    expect(shown).toMatchObject({
      ok: true,
      value: {
        page: 2,
        handle: { ok: false, error: { code: "signer_unavailable", reason: "no key in the Data directory" } },
      },
    });
  });
});

describe("showBook on a PDF file of no bytes", () => {
  it("refuses page 1, saying the PDF has no pages", async () => {
    const server = new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: [aBook({ id: 42, formats: ["PDF"] })] },
      files: { "My_Books/42/PDF": new Uint8Array() },
    });
    const texts = new FakeBookTextSource();
    texts.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "empty" });
    const ports = { server, libraries: createLibraryResolver({ server }), texts, signer: new FakeSigner() };
    const shown = await showBook(ports, { bookId: 42 });
    expect(shown).toEqual({
      ok: false,
      error: { code: "invalid_position", page: 1, pageCount: 0, libraryId: "My_Books" },
    });
  });
});
