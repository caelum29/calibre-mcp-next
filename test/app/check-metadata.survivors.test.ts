// Use-case seam: what the mutation run of #456 showed the first tests left open: Content Server
// failures, the cap's edge and book_ids past it, a call's empty checks, the words of each ISBN
// finding, and Cursors a call cannot continue.
import { describe, expect, it } from "vitest";
import { checkMetadata, type CheckMetadataRequest } from "../../src/app/check-metadata.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { PageRequest } from "../../src/domain/book/search.js";
import type { Book } from "../../src/domain/book/book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { MAX_CHECKED_BOOKS, type MetadataCheckRun } from "../../src/domain/curation/check-run.js";
import { METADATA_CHECKS } from "../../src/domain/curation/metadata-check.js";
import { encodeCursor } from "../../src/domain/kernel/cursor.js";
import type { JsonObject } from "../../src/domain/kernel/json.js";
import { err } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const timeout: ContentServerError = { code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 };

const over = (server: FakeContentServer) => ({
  server,
  libraries: createLibraryResolver({ server }),
  settings: { writeEnabled: true },
});

const serving = (books: Book[]) =>
  new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books },
  });

async function run(server: FakeContentServer, request: Partial<CheckMetadataRequest> = {}): Promise<MetadataCheckRun> {
  const result = await checkMetadata(over(server), { limit: 50, ...request });
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

/** A Content Server whose searches after the first one time out. */
class SecondSearchFails extends FakeContentServer {
  #searched = 0;

  override search(libraryId: string, query: string, page: PageRequest) {
    this.#searched += 1;
    return this.#searched > 1 ? Promise.resolve(err(timeout)) : super.search(libraryId, query, page);
  }
}

const many = (count: number) => Array.from({ length: count }, () => aBook());

describe("checkMetadata: Content Server failures", () => {
  it("answers a failed search with the failure, in the Library it resolved", async () => {
    const server = serving([aBook()]);
    server.failSearchWith(timeout);
    expect(await checkMetadata(over(server), { limit: 50 })).toEqual({
      ok: false,
      error: { ...timeout, libraryId: "My_Books" },
    });
  });

  it("answers a failed read of the Book summaries with the failure, by query and by book_ids", async () => {
    const book = aBook();
    const server = serving([book]);
    server.failSummariesWith(timeout);
    const failed = { ok: false, error: { ...timeout, libraryId: "My_Books" } };
    expect(await checkMetadata(over(server), { limit: 50 })).toEqual(failed);
    expect(await checkMetadata(over(server), { limit: 50, bookIds: [book.id] })).toEqual(failed);
  });

  it("answers a failed second search page with the failure", async () => {
    const server = new SecondSearchFails({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: many(150) },
    });
    expect(await checkMetadata(over(server), { limit: 50 })).toEqual({
      ok: false,
      error: { ...timeout, libraryId: "My_Books" },
    });
  });
});

describe("checkMetadata: the cap and the selection", () => {
  it(`reads every Book when exactly ${MAX_CHECKED_BOOKS} match, uncapped`, async () => {
    const result = await run(serving(many(MAX_CHECKED_BOOKS)), { limit: 1 });
    expect(result).toMatchObject({ capped: false, matched: MAX_CHECKED_BOOKS, booksRead: MAX_CHECKED_BOOKS });
  });

  it(`reads no more than ${MAX_CHECKED_BOOKS} of the book_ids given, and says the run was capped`, async () => {
    const books = many(MAX_CHECKED_BOOKS + 3);
    const result = await run(serving(books), { bookIds: books.map((b) => b.id), limit: 1 });
    expect(result).toMatchObject({
      capped: true,
      matched: MAX_CHECKED_BOOKS + 3,
      booksRead: MAX_CHECKED_BOOKS,
      notFound: [],
    });
  });

  it("names neither a query nor book_ids for a run over the whole Library", async () => {
    const result = await run(serving([aBook()]), { query: "  " });
    expect(result).toMatchObject({ query: null, bookIds: null, booksRead: 1 });
  });

  it("runs every check when the call's checks are empty", async () => {
    const result = await run(serving([aBook()]), { checks: [] });
    expect(result.checks).toEqual(METADATA_CHECKS);
  });

  it("answers a Library the Content Server does not serve with library_not_found, not a refused Cursor", async () => {
    const result = await checkMetadata(over(serving([aBook()])), { limit: 50, library: "Nope" });
    expect(result).toMatchObject({ ok: false, error: { code: "library_not_found", reason: "unknown" } });
  });
});

describe("checkMetadata: what each ISBN finding says", () => {
  it("says how a valid ISBN is stored, and names the ISBN-13 to store in the advice", async () => {
    const isbn10 = aBook({ identifiers: { isbn: "0-13-235088-2" } });
    const hyphens = aBook({ identifiers: { isbn: "978-0-13-235088-4" } });
    const result = await run(serving([isbn10, hyphens]), { checks: ["isbn_not_13"] });
    expect(result.issues.map((issue) => [issue.message, issue.fix.advice])).toEqual([
      ['ISBN "0-13-235088-2" is stored as ISBN-10.', "Store it as the ISBN-13 9780132350884."],
      ['ISBN "978-0-13-235088-4" is stored with hyphens or spaces.', "Store it as the ISBN-13 9780132350884."],
    ]);
  });

  it("says a Book has no isbn identifier", async () => {
    const result = await run(serving([aBook()]), { checks: ["no_isbn"] });
    expect(result.issues[0]?.message).toBe("No isbn identifier.");
  });
});

describe("checkMetadata: Cursors it cannot continue", () => {
  it("refuses a Cursor of book_ids [1, 23] reused with book_ids [12, 3]", async () => {
    const server = serving([aBook({ id: 1 }), aBook({ id: 23 })]);
    const first = await run(server, { bookIds: [1, 23], limit: 1 });
    const reused = await checkMetadata(over(server), { bookIds: [12, 3], limit: 1, cursor: first.nextCursor ?? "" });
    expect(reused).toEqual({ ok: false, error: { code: "invalid_cursor", reason: "other_run" } });
  });

  it("continues a Cursor of book_ids [1, 23] given again in another order", async () => {
    const server = serving([aBook({ id: 1 }), aBook({ id: 23 })]);
    const first = await run(server, { bookIds: [1, 23], limit: 1 });
    const second = await run(server, { bookIds: [23, 1], limit: 1, cursor: first.nextCursor ?? "" });
    expect(second.issues.map((issue) => issue.bookId)).toEqual([23]);
  });

  const valid: JsonObject = { l: "My_Books", q: "", b: [], c: ["no_isbn"], o: 1 };
  it.each<[string, JsonObject]>([
    ["a Library that is not text", { l: 7 }],
    ["a query that is not text", { q: null }],
    ["a negative offset", { o: -1 }],
    ["book_ids that are not a list", { b: "3" }],
    ["book_ids that are not counts", { b: [3, -1] }],
    ["checks that are not a list", { c: "no_isbn" }],
    ["a check no tool runs", { c: ["no_isbn", "no_title"] }],
  ])("refuses a Cursor of this tool with %s as unreadable", async (_title, broken) => {
    const cursor = encodeCursor("calibre_check_metadata", { ...valid, ...broken });
    const result = await checkMetadata(over(serving([aBook()])), { limit: 1, cursor });
    expect(result).toEqual({ ok: false, error: { code: "invalid_cursor", reason: "unreadable" } });
  });

  it("continues a Cursor of this tool with every field readable", async () => {
    const cursor = encodeCursor("calibre_check_metadata", valid);
    const result = await run(serving([aBook(), aBook()]), { limit: 1, cursor });
    expect(result).toMatchObject({ offset: 1, checks: ["no_isbn"], total: 2 });
  });
});
