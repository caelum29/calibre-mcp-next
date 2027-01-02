// Use-case seam (#138): a failure after the Library is resolved carries its Library ID, so the
// `tool call` line and Recent errors name it; a failure before resolution carries none. Each call
// names the Library by its display name: the stamp is the ID, never the name.
import { describe, expect, it } from "vitest";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { createSnowballStemmer } from "../../src/adapters/matching/snowball-stemmer.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { searchFullText } from "../../src/app/search-full-text.js";
import { readBook, type ReadBookRequest } from "../../src/app/read-book.js";
import { createVmRegexScanner } from "../../src/adapters/matching/vm-regex-scanner.js";
import { searchInBook, type SearchInBookRequest } from "../../src/app/search-in-book.js";
import { getBookOutline } from "../../src/app/book-outline.js";
import { MAX_SECTION_LEVEL } from "../../src/domain/outline/section-depth.js";
import { findBooks } from "../../src/app/find-books.js";
import { getBook } from "../../src/app/get-book.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeFigureInventorySource } from "../fakes/fake-figure-inventory-source.js";
import { ManualClock } from "../fakes/manual-clock.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const url = "http://localhost:8080";
const unreachable: ContentServerError = { code: "unreachable", retryable: true, url };
const book = aBook({ id: 42, uuid: "0d6f0a3e-8a0e-4c1b-9a37-1f2e3d4c5b6a", formats: ["PDF"] });

function server(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [book] },
  });
}

describe("getBook", () => {
  it("stamps the Library ID on a Content Server failure after the Library is resolved", async () => {
    const shelf = server();
    shelf.failSearchWith(unreachable);
    const result = await getBook(
      { server: shelf, libraries: createLibraryResolver({ server: shelf }), settings: { serverUrl: url } },
      { id: book.uuid, library: "My Books" },
    );
    expect(result).toEqual({ ok: false, error: { ...unreachable, libraryId: "My_Books" } });
  });

  it("stamps the Library ID on a Book lookup failure, not turning it into book_not_found", async () => {
    const shelf = server();
    shelf.failBookWith(unreachable);
    const result = await getBook(
      { server: shelf, libraries: createLibraryResolver({ server: shelf }), settings: { serverUrl: url } },
      { id: 42, library: "My Books" },
    );
    expect(result).toEqual({ ok: false, error: { ...unreachable, libraryId: "My_Books" } });
  });
});

describe("findBooks", () => {
  it("stamps the Library ID on a search failure after the Library is resolved", async () => {
    const shelf = server();
    shelf.failSearchWith(unreachable);
    const result = await findBooks(
      { server: shelf, libraries: createLibraryResolver({ server: shelf }) },
      { query: "tags:python", limit: 5, library: "My Books" },
    );
    expect(result).toEqual({ ok: false, error: { ...unreachable, libraryId: "My_Books" } });
  });
});

describe("searchFullText", () => {
  it("stamps the Library ID on a full-text search failure after the Library is resolved", async () => {
    const shelf = server();
    shelf.failFullTextWith(unreachable);
    const ports = {
      server: shelf,
      libraries: createLibraryResolver({ server: shelf }),
      stemmer: createSnowballStemmer(),
      clock: new ManualClock(),
    };
    const result = await searchFullText(ports, { query: "event", limit: 5, library: "My Books" });
    expect(result).toEqual({ ok: false, error: { ...unreachable, libraryId: "My_Books" } });
  });

  it("fails the whole search, stamped, when full-text search turns off between matches and snippets", async () => {
    const shelf = new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      ftsLibraryIds: [myBooks.id],
      books: { [myBooks.id]: [book] },
      fullText: { [myBooks.id]: { event: { bookIds: [42] } } },
    });
    const off = { code: "fts_disabled", retryable: false, url, libraryId: myBooks.id } as const;
    shelf.failSnippetsWith(42, off);
    const ports = {
      server: shelf,
      libraries: createLibraryResolver({ server: shelf }),
      stemmer: createSnowballStemmer(),
      clock: new ManualClock(),
    };
    expect(await searchFullText(ports, { query: "event", limit: 5, library: "My Books" })).toEqual({
      ok: false,
      error: off,
    });
  });
});

const locked = { code: "file_encrypted", retryable: false, format: "pdf" } as const;

/** A fake Book text source holding Book 42 of My_Books. */
const texts = () => new FakeBookTextSource({ "My_Books/42": { pdf: "Chapter one. The keeper counted the ships." } });

/** The ports of readBook over a shelf and its Book texts. */
const readPorts = (shelf: FakeContentServer, source: FakeBookTextSource) => ({
  libraries: createLibraryResolver({ server: shelf }),
  texts: source,
  inventories: new FakeFigureInventorySource(source),
});

const read = (source: FakeBookTextSource, request: Partial<ReadBookRequest> = {}) =>
  readBook(readPorts(server(), source), { id: 42, maxChars: 4000, library: "My Books", ...request });

describe("readBook", () => {
  it.each([unreachable, locked])("stamps the Library ID on a Book text failure ($code)", async (failure) => {
    const source = texts();
    source.failWith(failure);
    expect(await read(source)).toEqual({ ok: false, error: { ...failure, libraryId: "My_Books" } });
  });

  it("stamps the Library ID on an offset outside the Book text", async () => {
    expect(await read(texts(), { offset: 999 })).toMatchObject({
      ok: false,
      error: { code: "invalid_position", reason: "out_of_range", libraryId: "My_Books" },
    });
  });
});

const search = (source: FakeBookTextSource, request: Partial<SearchInBookRequest> = {}) =>
  searchInBook(
    { libraries: createLibraryResolver({ server: server() }), texts: source, scanner: createVmRegexScanner() },
    { id: 42, query: "keeper", mode: "literal", limit: 5, library: "My Books", ...request },
  );

describe("searchInBook", () => {
  it.each([unreachable, locked])("stamps the Library ID on a Book text failure ($code)", async (failure) => {
    const source = texts();
    source.failWith(failure);
    expect(await search(source)).toEqual({ ok: false, error: { ...failure, libraryId: "My_Books" } });
  });

  it("stamps the Library ID on a query refused once the Book text is read", async () => {
    expect(await search(texts(), { query: "  " })).toMatchObject({
      ok: false,
      error: { code: "invalid_pattern", libraryId: "My_Books" },
    });
  });
});

describe("getBookOutline", () => {
  it.each([unreachable, locked])("stamps the Library ID on a Book text failure ($code)", async (failure) => {
    const source = texts();
    source.failWith(failure);
    const result = await getBookOutline(
      { libraries: createLibraryResolver({ server: server() }), texts: source },
      { id: 42, library: "My Books", maxLevel: MAX_SECTION_LEVEL },
    );
    expect(result).toEqual({ ok: false, error: { ...failure, libraryId: "My_Books" } });
  });
});

/** Each use-case called the same way, over the shelf `server` and Book texts. */
function everyUseCase(shelf: FakeContentServer, library: string) {
  const source = texts();
  const settings = { serverUrl: url };
  return {
    getBook: () =>
      getBook({ server: shelf, libraries: createLibraryResolver({ server: shelf }), settings }, { id: 42, library }),
    findBooks: () =>
      findBooks({ server: shelf, libraries: createLibraryResolver({ server: shelf }) }, { limit: 5, library }),
    searchFullText: () =>
      searchFullText(
        {
          server: shelf,
          libraries: createLibraryResolver({ server: shelf }),
          stemmer: createSnowballStemmer(),
          clock: new ManualClock(),
        },
        { query: "x", limit: 5, library },
      ),
    readBook: () => readBook(readPorts(shelf, source), { id: 42, maxChars: 100, library }),
    searchInBook: () =>
      searchInBook(
        { libraries: createLibraryResolver({ server: shelf }), texts: source, scanner: createVmRegexScanner() },
        { id: 42, query: "x", mode: "literal", limit: 5, library },
      ),
    getBookOutline: () =>
      getBookOutline(
        { libraries: createLibraryResolver({ server: shelf }), texts: source },
        { id: 42, library, maxLevel: MAX_SECTION_LEVEL },
      ),
  };
}

const useCaseNames = [
  "getBook",
  "findBooks",
  "searchFullText",
  "readBook",
  "searchInBook",
  "getBookOutline",
] as const satisfies readonly (keyof ReturnType<typeof everyUseCase>)[];

describe("before the Library is resolved", () => {
  it.each(useCaseNames)("%s: a library info failure carries no Library ID", async (name) => {
    const shelf = server();
    shelf.failWith(unreachable);
    expect(await everyUseCase(shelf, "My Books")[name]()).toEqual({ ok: false, error: unreachable });
  });

  it.each(useCaseNames)("%s: library_not_found names only what the call asked for", async (name) => {
    expect(await everyUseCase(server(), "Nope")[name]()).toEqual({
      ok: false,
      error: { code: "library_not_found", reason: "unknown", libraryId: "Nope", known: ["My_Books"] },
    });
  });

  it("searchInBook: a regex refused before any Book text carries no Library ID", async () => {
    const result = await searchInBook(
      { libraries: createLibraryResolver({ server: server() }), texts: texts(), scanner: createVmRegexScanner() },
      { id: 42, query: "(a+)+$", mode: "regex", limit: 5, library: "My Books" },
    );
    expect(result.ok ? "ok" : [result.error.code, "libraryId" in result.error]).toEqual(["invalid_pattern", false]);
  });

  it("readBook: a cursor and an offset together carry no Library ID", async () => {
    const result = await readBook(readPorts(server(), texts()), {
      id: 42,
      maxChars: 100,
      library: "My Books",
      cursor: "any",
      offset: 0,
    });
    expect(result).toEqual({ ok: false, error: { code: "invalid_position", reason: "cursor_and_offset" } });
  });
});
