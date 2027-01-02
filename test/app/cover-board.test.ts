// Use-case seam (#24, ADR-0012): the Cover board resolves a Widget handle by fetching the named
// Books' metadata and covers. Nothing is searched again, so a process that did not run the search
// (a second FakeSigner with the same key: another process on the Data directory) shows the same
// Books in the same order; a handle it cannot trust is a clear failure, never another search's Books.
import { describe, expect, it } from "vitest";
import { createCoverBoard } from "../../src/app/cover-board.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { issueWidgetHandle } from "../../src/domain/widget/widget-handle.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { coverKey, FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { err } from "../../src/domain/kernel/result.js";
import type { ContentServer } from "../../src/app/ports/content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const serverUrl = "http://localhost:8080";
const JPEG = { mimeType: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) };

const emma = aBook({ id: 3, title: "Emma", authors: ["Jane Austen"] });
const dune = aBook({ id: 7, title: "Dune", authors: ["Frank Herbert"] });
const ubik = aBook({ id: 9, title: "Ubik", authors: ["Philip K. Dick"] });

function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [dune, emma, ubik] },
    covers: { [coverKey(myBooks.id, 7)]: JPEG },
  });
}

/** The board of a process with its own Signer over the shared key. */
const boardOf = (server: FakeContentServer) =>
  createCoverBoard({
    server,
    libraries: createLibraryResolver({ server }),
    signer: new FakeSigner(),
    settings: { serverUrl },
  });

/** A handle another process issued for what its search ranked. */
const issued = (libraryId: string, bookIds: number[], label?: string) =>
  issueWidgetHandle(new FakeSigner(), { libraryId, bookIds, label });

describe("coverBoard", () => {
  it("resolves another process's handle to the same Books in the same order, with no search", async () => {
    const server = shelf();
    const result = await boardOf(server)({ handle: issued("My_Books", [7, 3, 9], "tags:fiction") });
    expect(result.ok && result.value.books.map((b) => [b.id, b.title, b.authors])).toEqual([
      [7, "Dune", ["Frank Herbert"]],
      [3, "Emma", ["Jane Austen"]],
      [9, "Ubik", ["Philip K. Dick"]],
    ]);
    expect(server.searches).toEqual([]);
  });

  it("names the Library and the search's label, and links each Book to Calibre's web UI", async () => {
    const result = await boardOf(shelf())({ handle: issued("My_Books", [7], "tags:fiction") });
    expect(result).toMatchObject({
      ok: true,
      value: {
        libraryId: "My_Books",
        label: "tags:fiction",
        books: [{ id: 7, link: "http://localhost:8080/#book_id=7&library_id=My_Books&panel=book_details" }],
      },
    });
  });

  it("carries each Book's cover thumbnail, and none for a Book without one", async () => {
    const result = await boardOf(shelf())({ handle: issued("My_Books", [7, 3]) });
    expect(result.ok && result.value.books.map((b) => b.cover)).toEqual([JPEG, null]);
  });

  it("still shows the Books when a cover cannot be fetched", async () => {
    const server = shelf();
    server.failCoverWith({ code: "timeout", retryable: true, url: serverUrl, attempts: 1 });
    const result = await boardOf(server)({ handle: issued("My_Books", [7, 3]) });
    expect(result.ok && result.value.books.map((b) => [b.id, b.cover])).toEqual([
      [7, null],
      [3, null],
    ]);
  });

  it("leaves out a Book deleted since the search", async () => {
    const result = await boardOf(shelf())({ handle: issued("My_Books", [7, 404, 9]) });
    expect(result.ok && result.value.books.map((b) => b.id)).toEqual([7, 9]);
  });

  it("refuses a handle for a Library that no longer exists", async () => {
    const result = await boardOf(shelf())({ handle: issued("Old_Library", [7, 3, 9]) });
    expect(result).toMatchObject({ ok: false, error: { code: "library_not_found" } });
  });

  it.each([
    ["a garbage handle", () => "garbage"],
    [
      "a handle another key signed",
      () => issueWidgetHandle(new FakeSigner("other"), { libraryId: "My_Books", bookIds: [7] }),
    ],
  ])("refuses %s as invalid_handle, showing no Books", async (_name, handle) => {
    const server = shelf();
    expect(await boardOf(server)({ handle: handle() })).toEqual({ ok: false, error: { code: "invalid_handle" } });
    expect(server.searches).toEqual([]);
  });

  it("fails as a value when the Content Server cannot be reached", async () => {
    const server = shelf();
    server.failWith({ code: "unreachable", retryable: true, url: serverUrl });
    const result = await boardOf(server)({ handle: issued("My_Books", [7]) });
    expect(result).toMatchObject({ ok: false, error: { code: "unreachable" } });
  });
});

describe("coverBoard failures (#24 survivors)", () => {
  it("fails with the Library named when the Content Server cannot give the Books", async () => {
    const fake = shelf();
    // library info still answers; only the Book summaries read fails
    const server: ContentServer = {
      libraryInfo: () => fake.libraryInfo(),
      ftsEnabled: (l) => fake.ftsEnabled(l),
      bookCount: (l) => fake.bookCount(l),
      customColumns: (l) => fake.customColumns(l),
      searchTerms: (l) => fake.searchTerms(l),
      namedSearches: (l) => fake.namedSearches(l),
      savedSearches: (l) => fake.savedSearches(l),
      virtualLibraries: (l) => fake.virtualLibraries(l),
      virtualLibraryCounts: (l) => fake.virtualLibraryCounts(l),
      search: (l, q, p) => fake.search(l, q, p),
      book: (l, id) => fake.book(l, id),
      formatFile: (file, limits) => fake.formatFile(file, limits),
      dataFile: (l, id, n) => fake.dataFile(l, id, n),
      formatRange: (file, range) => fake.formatRange(file, range),
      dataFiles: (l, id) => fake.dataFiles(l, id),
      lookupMetadata: (l, id, q) => fake.lookupMetadata(l, id, q),
      coverThumbnail: (l, id) => fake.coverThumbnail(l, id),
      cover: (l, id) => fake.cover(l, id),
      ftsSearch: (l, q) => fake.ftsSearch(l, q),
      ftsSnippets: (l, id, q) => fake.ftsSnippets(l, id, q),
      writeAccess: (l) => fake.writeAccess(l),
      annotations: (l, search) => fake.annotations(l, search),
      notes: (l, q) => fake.notes(l, q),
      note: (l, ref) => fake.note(l, ref),
      categories: (l) => fake.categories(l),
      categoryItems: (l, c, p) => fake.categoryItems(l, c, p),
      bookSummaries: () => Promise.resolve(err({ code: "server_error", retryable: true, url: serverUrl, status: 503 })),
    };
    const board = createCoverBoard({
      server,
      libraries: createLibraryResolver({ server }),
      signer: new FakeSigner(),
      settings: { serverUrl },
    });
    expect(await board({ handle: issued("My_Books", [7]) })).toEqual({
      ok: false,
      error: { code: "server_error", retryable: true, url: serverUrl, status: 503, libraryId: "My_Books" },
    });
  });
});

describe("coverBoard of a long page", () => {
  it("gives every Book once, in the handle's order, however many covers it fetches at a time", async () => {
    const many = Array.from({ length: 9 }, (_, i) => aBook({ id: 200 + i }));
    const server = new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: many },
    });
    const order = [208, 200, 207, 201, 206, 202, 205, 203, 204];
    const result = await boardOf(server)({ handle: issued("My_Books", order) });
    expect(result.ok && result.value.books.map((b) => b.id)).toEqual(order);
    expect(server.coverCalls).toHaveLength(9);
  });
});
