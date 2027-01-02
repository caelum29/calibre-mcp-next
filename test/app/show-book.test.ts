// Use-case seam (#713, ADR-0051): calibre_show_book's place. The PDF's page count comes from the page
// breaks of its Book text (pdftotext ends every page with `\f`, the last one too); a page outside it is
// refused; without the Book text the page still opens with the count unknown; the Reader's Handle names
// the Library, the Book, the Format and the file's version.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { showBook } from "../../src/app/show-book.js";
import type { Signer } from "../../src/app/ports/runtime.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err } from "../../src/domain/kernel/result.js";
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
      value: { libraryId: "My_Books", bookId: 42, format: "PDF", version: served.value.version, page: 2 },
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

/** Ports over `server` for the Book and its file, and `resolver` for the Library and the book id. */
const portsOver = (server: Pick<FakeContentServer, "book" | "formatRange">, resolver: FakeContentServer) => ({
  server,
  libraries: createLibraryResolver({ server: resolver }),
  texts: new FakeBookTextSource({ "Work/42": { pdf: THREE_PAGES }, "My_Books/42": { pdf: THREE_PAGES } }),
  signer: new FakeSigner(),
});

describe("showBook's Library and failures (#713 survivors)", () => {
  const work = aLibrary({ id: "Work", name: "Work shelf" });

  function twoLibraries(): FakeContentServer {
    return new FakeContentServer({
      info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: [aBook({ id: 42, formats: ["EPUB"] })], [work.id]: [aBook({ id: 42, formats: ["PDF"] })] },
    });
  }

  it("opens the Book in the Library asked for by its display name", async () => {
    const server = twoLibraries();
    const shown = await showBook(portsOver(server, server), { bookId: 42, library: "Work shelf" });
    expect(shown).toMatchObject({ ok: true, value: { libraryId: "Work", pages: { count: 3 } } });
  });

  it("refuses a Library that does not exist", async () => {
    const server = twoLibraries();
    const shown = await showBook(portsOver(server, server), { bookId: 42, library: "Gone" });
    expect(shown).toMatchObject({ ok: false, error: { code: "library_not_found" } });
  });

  it("refuses a uuid no Book has", async () => {
    const server = twoLibraries();
    const shown = await showBook(portsOver(server, server), { bookId: "uuid:00000000-0000-0000-0000-000000000000" });
    expect(shown).toEqual({
      ok: false,
      error: { code: "book_not_found", id: "uuid:00000000-0000-0000-0000-000000000000", libraryId: "My_Books" },
    });
  });

  it("passes on a Content Server failure while loading the Book", async () => {
    const server = twoLibraries();
    server.failBookWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
    const shown = await showBook(portsOver(server, server), { bookId: 42, library: "Work" });
    expect(shown).toMatchObject({ ok: false, error: { code: "unreachable", libraryId: "Work" } });
  });

  it("passes on a Content Server failure while reading the file's version, not as a page", async () => {
    const server = twoLibraries();
    const failing = {
      book: server.book.bind(server),
      formatRange: () =>
        Promise.resolve(err<ContentServerError>({ code: "bad_response", retryable: false, status: 404, url: "x" })),
    };
    const shown = await showBook(portsOver(failing, server), { bookId: 42, library: "Work" });
    expect(shown).toMatchObject({ ok: false, error: { code: "bad_response", libraryId: "Work" } });
  });
});

/** Ports over a Book 42 with a PDF only, so an offset needs no format, and Book 7 with an EPUB and a PDF. */
function placeShelf(texts: FakeTexts) {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: {
      [myBooks.id]: [aBook({ id: 42, formats: ["PDF"] }), aBook({ id: 7, formats: ["EPUB", "PDF"] })],
    },
    files: { "My_Books/42/PDF": new TextEncoder().encode("%PDF"), "My_Books/7/PDF": new TextEncoder().encode("%PDF") },
  });
  const source = new FakeBookTextSource(texts);
  const libraries = createLibraryResolver({ server });
  return { ports: { server, libraries, texts: source, signer: new FakeSigner() }, source };
}

const threePagePlaces = () => placeShelf({ "My_Books/42": { pdf: THREE_PAGES }, "My_Books/7": { pdf: THREE_PAGES } });

describe("showBook at a character offset (#715)", () => {
  it.each([
    { offset: 0, page: 1 },
    { offset: 4, page: 2 },
    { offset: 10, page: 2 },
    { offset: 12, page: 3 },
    { offset: 17, page: 3 },
  ])("opens page $page for offset $offset", async ({ offset, page }) => {
    const shown = await showBook(threePagePlaces().ports, { bookId: 42, offset });
    expect(shown).toMatchObject({ ok: true, value: { page, offset, pages: { count: 3 } } });
  });

  it("has no offset and no quote when opened by page", async () => {
    const shown = await showBook(threePagePlaces().ports, { bookId: 42, page: 2 });
    expect(shown).toMatchObject({ ok: true, value: { offset: null, quote: null } });
  });

  it("refuses page and offset together, naming no Library", async () => {
    const shown = await showBook(threePagePlaces().ports, { bookId: 42, page: 2, offset: 4 });
    expect(shown).toEqual({ ok: false, error: { code: "invalid_input", reason: "page_and_offset" } });
  });

  it.each([18, -1])("refuses offset %i, saying the text length", async (offset) => {
    const shown = await showBook(threePagePlaces().ports, { bookId: 42, offset });
    expect(shown).toEqual({
      ok: false,
      error: { code: "invalid_position", offset, totalChars: 18, libraryId: "My_Books" },
    });
  });

  it("fails with the extraction's own error when the PDF has no text layer", async () => {
    const { ports, source } = threePagePlaces();
    source.failWith({ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" });
    const shown = await showBook(ports, { bookId: 42, offset: 4 });
    expect(shown).toMatchObject({ ok: false, error: { code: "no_text_layer", libraryId: "My_Books" } });
  });

  it("opens an offset given with format=pdf on a Book whose default text is the EPUB", async () => {
    const shown = await showBook(threePagePlaces().ports, { bookId: 7, offset: 4, format: "pdf" });
    expect(shown).toMatchObject({ ok: true, value: { page: 2 } });
  });

  it("refuses an offset without format when the Book's default text is not the PDF's", async () => {
    const { ports, source } = threePagePlaces();
    const shown = await showBook(ports, { bookId: 7, offset: 4 });
    expect(shown).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "other_text", formats: ["EPUB", "PDF"], libraryId: "My_Books" },
    });
    expect(source.requests).toEqual([]);
  });

  it.each([{ offset: 4 }, { page: 2 }, {}])("refuses format=EPUB with %o", async (place) => {
    const shown = await showBook(threePagePlaces().ports, { bookId: 7, format: "EPUB", ...place });
    expect(shown).toEqual({
      ok: false,
      error: {
        code: "invalid_input",
        reason: "other_format",
        format: "EPUB",
        formats: ["EPUB", "PDF"],
        libraryId: "My_Books",
      },
    });
  });
});

// Page 1 [0, 36): "Basics" at 11. Page 2 [37, 83): "Details" at 55. Page 3 [84, 97): "Closing" at 84.
const SECTIONED =
  "Chapter 0\n\nBasics\nAll about basics.\n\fMore basics here.\nDetails\nThe details follow.\n\fClosing\nBye.\n\f";
const outlineSources = {
  pdfOutline: [
    { title: "Basics", level: 1, page: 1 },
    { title: "Details", level: 2, page: 2 },
    { title: "Closing", level: 1, page: 3 },
  ],
};

const sectioned = () => placeShelf({ "My_Books/42": { pdf: { text: SECTIONED, outlineSources } } }).ports;

describe("showBook's section of the place (#715)", () => {
  it.each([
    { offset: 11, section: "Basics" },
    { offset: 37, section: "Basics" },
    { offset: 63, section: "Details" },
    { offset: 84, section: "Closing" },
  ])("names $section for offset $offset, the section holding that character", async ({ offset, section }) => {
    const shown = await showBook(sectioned(), { bookId: 42, offset });
    expect(shown).toMatchObject({ ok: true, value: { section } });
  });

  it.each([
    { page: 1, section: null },
    { page: 2, section: "Basics" },
    { page: 3, section: "Closing" },
  ])("names $section for page $page, the section holding the page's start", async ({ page, section }) => {
    const shown = await showBook(sectioned(), { bookId: 42, page });
    expect(shown).toMatchObject({ ok: true, value: { section } });
  });

  it("names no section for a Book without an Outline", async () => {
    const shown = await showBook(threePagePlaces().ports, { bookId: 42, offset: 4 });
    expect(shown).toMatchObject({ ok: true, value: { section: null } });
  });
});

describe("showBook's quote at the offset (#715)", () => {
  it.each([
    { title: "to the end of the sentence", text: "Pi is 3.14 here. Next one.\f", offset: 0, quote: "Pi is 3.14 here." },
    { title: "to the end of the line", text: "A heading\nThe body.\f", offset: 2, quote: "heading" },
    { title: "to the end of the page", text: "no stop here\fNext page.\f", offset: 3, quote: "stop here" },
    { title: "from a text of one page", text: "no break here\f", offset: 3, quote: "break here" },
    { title: "without trailing spaces", text: "word   \fnext", offset: 0, quote: "word" },
    { title: "with an emoji inside it", text: "a \u{1F600} b.\f", offset: 0, quote: "a \u{1F600} b." },
    { title: "past a heading's number", text: "1. Introduction\nBody.\f", offset: 0, quote: "1. Introduction" },
    { title: "past an appendix letter", text: "A. Tables\nBody.\f", offset: 0, quote: "A. Tables" },
    { title: "past the blank lines first", text: "\n\n  Title\nBody.\f", offset: 0, quote: "Title" },
    { title: "none at a page break", text: THREE_PAGES, offset: 3, quote: null },
    { title: "at most 300 characters", text: `${"a".repeat(400)}\f`, offset: 0, quote: "a".repeat(300) },
    { title: "not half an emoji", text: `${"a".repeat(299)}\u{1F600} tail\f`, offset: 0, quote: "a".repeat(299) },
  ])("takes it $title", async ({ text, offset, quote }) => {
    const shown = await showBook(placeShelf({ "My_Books/42": { pdf: text } }).ports, { bookId: 42, offset });
    expect(shown).toMatchObject({ ok: true, value: { quote } });
  });
});

describe("showBook on a PDF whose Book text has no page breaks, as ebook-convert writes it (#971)", () => {
  const prose = "The keeper counted the ships that passed in the night.\n".repeat(20);
  const unpaged = () => placeShelf({ "My_Books/42": { pdf: `Chapter 1\n${prose}\nChapter 2\n${prose}` } }).ports;

  it("opens the page asked for, the page count unknown and no section named", async () => {
    const shown = await showBook(unpaged(), { bookId: 42, page: 5 });
    expect(shown).toMatchObject({
      ok: true,
      value: { page: 5, pages: null, section: null, offset: null, quote: null },
    });
  });

  it("refuses page 0", async () => {
    const shown = await showBook(unpaged(), { bookId: 42, page: 0 });
    expect(shown).toMatchObject({ ok: false, error: { code: "invalid_position", page: 0, pageCount: null } });
  });

  it.each([{ offset: 30 }, { offset: 999_999 }])(
    "refuses offset $offset, since its page is not known",
    async ({ offset }) => {
      const shown = await showBook(unpaged(), { bookId: 42, offset });
      expect(shown).toEqual({
        ok: false,
        error: { code: "invalid_position", reason: "no_page_breaks", libraryId: "My_Books" },
      });
    },
  );

  it("opens page 1 of 1 for a PDF of one page, whose text ends in its page break", async () => {
    const { ports } = placeShelf({ "My_Books/42": { pdf: "One page.\f" } });
    const shown = await showBook(ports, { bookId: 42 });
    expect(shown).toMatchObject({ ok: true, value: { page: 1, pages: { count: 1, span: { start: 0, end: 9 } } } });
  });
});
