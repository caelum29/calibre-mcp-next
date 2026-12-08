// Use-case seam: finding Books with a Calibre search expression over FakeContentServer (issue #17).
import { describe, expect, it } from "vitest";
import { findBooks } from "../../src/app/find-books.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });

/** The use-case's ports over one fake Content Server, with the real LibraryResolver over it. */
const over = (server: FakeContentServer) => ({ server, libraries: createLibraryResolver({ server }) });

/** My_Books holds 212 Books tagged python, in Calibre's order; Work holds 3 other Books. */
function pythonShelf(): FakeContentServer {
  const python = Array.from({ length: 212 }, (_, i) => aBook({ title: `Python ${String(i + 1).padStart(3, "0")}` }));
  const other = [aBook(), aBook(), aBook()];
  return new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: python, [work.id]: other },
    matches: { [myBooks.id]: { 'tags:"python"': python.map((b) => b.id) } },
  });
}

const idsOf = (books: { id: number }[]) => books.map((b) => b.id);

describe("findBooks", () => {
  it("gives the first page of matching Books with the total and a cursor that continues it", async () => {
    const server = pythonShelf();
    const first = await findBooks(over(server), { query: 'tags:"python"', limit: 20 });
    if (!first.ok) throw new Error(JSON.stringify(first.error));
    expect(first.value).toMatchObject({ libraryId: "My_Books", query: 'tags:"python"', total: 212, offset: 0 });
    expect(first.value.books).toHaveLength(20);
    expect(first.value.books[0]).toMatchObject({ title: "Python 001", authors: ["Test Author"] });
    expect(first.value.nextCursor).toEqual(expect.any(String));

    const second = await findBooks(over(server), { limit: 20, cursor: first.value.nextCursor ?? "" });
    if (!second.ok) throw new Error(JSON.stringify(second.error));
    expect(second.value).toMatchObject({ libraryId: "My_Books", query: 'tags:"python"', total: 212, offset: 20 });
    expect(second.value.books[0]).toMatchObject({ title: "Python 021" });
    expect(idsOf(second.value.books)).not.toContain(first.value.books[0]?.id);
  });

  it("gives only the total for limit 0, with no Books and no cursor", async () => {
    const result = await findBooks(over(pythonShelf()), { query: 'tags:"python"', limit: 0 });
    expect(result).toEqual({
      ok: true,
      value: {
        libraryId: "My_Books",
        query: 'tags:"python"',
        sort: "title",
        total: 212,
        offset: 0,
        books: [],
        nextCursor: null,
        hints: [],
        sentQuery: null,
      },
    });
  });

  it("answers a search that matches nothing with an empty page, not a failure", async () => {
    const result = await findBooks(over(pythonShelf()), { query: 'authors:"Tolkein"', limit: 20 });
    expect(result).toMatchObject({ ok: true, value: { total: 0, books: [], nextCursor: null } });
  });

  it("points out an unclosed quote in an expression that matched nothing", async () => {
    const result = await findBooks(over(pythonShelf()), { query: 'tags:"detective', limit: 20 });
    expect(result).toMatchObject({ ok: true, value: { total: 0, hints: [expect.stringMatching(/unclosed quote/)] } });
  });

  it("hands the Calibre expression to the Content Server unchanged", async () => {
    const server = pythonShelf();
    await findBooks(over(server), { query: 'series:"=Dune" and rating:>=4', limit: 20 });
    expect(server.searches).toEqual([
      { libraryId: "My_Books", query: 'series:"=Dune" and rating:>=4', offset: 0, limit: 20, sort: "title" },
    ]);
  });

  it("gives no cursor on the last page", async () => {
    const server = pythonShelf();
    const first = await findBooks(over(server), { query: 'tags:"python"', limit: 200 });
    const last = await findBooks(over(server), { limit: 200, cursor: (first.ok && first.value.nextCursor) || "" });
    expect(last).toMatchObject({ ok: true, value: { offset: 200, nextCursor: null } });
    expect(last.ok && last.value.books).toHaveLength(12);
  });

  it("searches every Book of the named Library when there is no expression", async () => {
    const result = await findBooks(over(pythonShelf()), { library: "Work", limit: 20 });
    expect(result).toMatchObject({ ok: true, value: { libraryId: "Work", query: "", total: 3 } });
  });

  it("takes a Library's display name for its Library ID", async () => {
    const result = await findBooks(over(pythonShelf()), { library: "My Books", query: 'tags:"python"', limit: 1 });
    expect(result).toMatchObject({ ok: true, value: { libraryId: "My_Books", total: 212 } });
  });

  it("refuses a Library the Content Server does not serve, naming the ones it does", async () => {
    const result = await findBooks(over(pythonShelf()), { library: "Nope", limit: 20 });
    expect(result).toEqual({
      ok: false,
      error: { code: "library_not_found", reason: "unknown", libraryId: "Nope", known: ["My_Books", "Work"] },
    });
  });

  it("refuses a cursor this server did not issue", async () => {
    for (const cursor of ["garbage", "eyJ2IjoxfQ", ""]) {
      const result = await findBooks(over(pythonShelf()), { limit: 20, cursor });
      expect(result).toEqual({ ok: false, error: { code: "invalid_cursor", reason: "unreadable" } });
    }
  });

  it("refuses a cursor repeated with another query or Library, never restarting at the first page", async () => {
    const server = pythonShelf();
    const first = await findBooks(over(server), { query: 'tags:"python"', limit: 20 });
    const cursor = (first.ok && first.value.nextCursor) || "";
    const otherQuery = await findBooks(over(server), { query: "tags:rust", limit: 20, cursor });
    const otherLibrary = await findBooks(over(server), { library: "Work", limit: 20, cursor });
    const refused = { ok: false, error: { code: "invalid_cursor", reason: "other_search" } };
    expect(otherQuery).toEqual(refused);
    expect(otherLibrary).toEqual(refused);
    const sameAgain = await findBooks(over(server), { library: "My Books", query: 'tags:"python"', limit: 20, cursor });
    expect(sameAgain).toMatchObject({ ok: true, value: { offset: 20 } });
  });

  it("passes a Content Server failure through as a value", async () => {
    const server = pythonShelf();
    server.failWith({ code: "unreachable", retryable: true, url: "http://localhost:8080" });
    expect(await findBooks(over(server), { query: "", limit: 20 })).toEqual({
      ok: false,
      error: { code: "unreachable", retryable: true, url: "http://localhost:8080" },
    });
  });

  it("passes Calibre's refusal of an expression it cannot parse through as a value", async () => {
    const server = pythonShelf();
    const refusal = {
      code: "invalid_query" as const,
      retryable: false as const,
      url: "http://localhost:8080",
      query: "(tags:python",
      reason: "Calibre failed to parse it",
    };
    server.failSearchWith(refusal);
    expect(await findBooks(over(server), { query: "(tags:python", limit: 20 })).toEqual({
      ok: false,
      error: { ...refusal, libraryId: "My_Books" },
    });
  });

  it("names no sent expression when the query has no ISBN to expand", async () => {
    const result = await findBooks(over(pythonShelf()), { query: 'tags:"python"', limit: 1 });
    expect(result).toMatchObject({ ok: true, value: { sentQuery: null } });
  });
});

// #237: Calibre matches an identifier as text, so the use-case sends an ISBN in both forms.
describe("findBooks with an ISBN", () => {
  const BOTH = "(identifiers:isbn:9780321127426 or identifiers:isbn:0321127420)";
  const asIsbn10 = aBook({ title: "Domain-Driven Design", identifiers: { isbn: "0321127420" } });
  const asIsbn13 = aBook({ title: "Domain-Driven Design, reprint", identifiers: { isbn: "9780321127426" } });

  /** The fake cannot evaluate Calibre's search: only the expression with both forms finds the two Books. */
  function isbnShelf(): FakeContentServer {
    return new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: [asIsbn10, asIsbn13] },
      matches: { [myBooks.id]: { [BOTH]: [asIsbn10.id, asIsbn13.id] } },
    });
  }

  it("finds a Book stored with the ISBN-13 by its ISBN-10", async () => {
    const result = await findBooks(over(isbnShelf()), { query: "isbn:0321127420", limit: 20 });
    expect(result.ok && idsOf(result.value.books)).toContain(asIsbn13.id);
  });

  it("finds a Book stored with the ISBN-10 by its hyphenated ISBN-13", async () => {
    const result = await findBooks(over(isbnShelf()), { query: "978-0-321-12742-6", limit: 20 });
    expect(result.ok && idsOf(result.value.books)).toContain(asIsbn10.id);
  });

  it("keeps the model's query in the result and names the expression sent", async () => {
    const server = isbnShelf();
    const result = await findBooks(over(server), { query: "isbn:0321127420", limit: 20 });
    expect(result).toMatchObject({ ok: true, value: { query: "isbn:0321127420", sentQuery: BOTH, total: 2 } });
    expect(server.searches.map((s) => s.query)).toEqual([BOTH]);
  });

  it("sends the same expansion for the next page, through a Cursor for the model's query", async () => {
    const server = isbnShelf();
    const first = await findBooks(over(server), { query: "isbn:0321127420", limit: 1 });
    const cursor = (first.ok && first.value.nextCursor) || "";
    const second = await findBooks(over(server), { query: "isbn:0321127420", limit: 1, cursor });
    expect(second).toMatchObject({ ok: true, value: { offset: 1, query: "isbn:0321127420", sentQuery: BOTH } });
    expect(second.ok && idsOf(second.value.books)).toEqual([asIsbn13.id]);
    expect(server.searches.map((s) => s.query)).toEqual([BOTH, BOTH]);
  });
});

// #179: "what did I add last week?" lists the newest Books first, each with the date it was added.
describe("findBooks newest first", () => {
  const OLD = "2024-02-11T22:43:18+00:00";
  const MIDDLE = "2026-11-26T07:39:59+00:00";
  const NEW = "2026-11-26T08:19:49+00:00";
  // In Calibre's default order (by title), which is not the order they were added in.
  const alice = aBook({ title: "Alice's Adventures in Wonderland", added: MIDDLE });
  const statistics = aBook({ title: "Introduction to Modern Statistics", added: OLD });
  const sicp = aBook({ title: "Structure and Interpretation of Computer Programs", added: NEW });

  function addedShelf(): FakeContentServer {
    return new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: [alice, statistics, sicp] },
    });
  }

  it("lists the Book added last first, each with the date it was added", async () => {
    const result = await findBooks(over(addedShelf()), { sort: "newest", limit: 20 });
    expect(result).toMatchObject({
      ok: true,
      value: {
        sort: "newest",
        total: 3,
        books: [
          { id: sicp.id, added: NEW },
          { id: alice.id, added: MIDDLE },
          { id: statistics.id, added: OLD },
        ],
      },
    });
  });

  it("asks the Content Server for the newest first", async () => {
    const server = addedShelf();
    await findBooks(over(server), { sort: "newest", limit: 20 });
    expect(server.searches).toEqual([{ libraryId: myBooks.id, query: "", offset: 0, limit: 20, sort: "newest" }]);
  });

  it("keeps Calibre's order by title without a sort", async () => {
    const result = await findBooks(over(addedShelf()), { limit: 20 });
    expect(result).toMatchObject({ ok: true, value: { sort: "title" } });
    expect(result.ok && idsOf(result.value.books)).toEqual([alice.id, statistics.id, sicp.id]);
  });

  it("continues the newest-first list from its Cursor without the sort repeated", async () => {
    const server = addedShelf();
    const first = await findBooks(over(server), { sort: "newest", limit: 1 });
    const cursor = (first.ok && first.value.nextCursor) || "";
    const second = await findBooks(over(server), { limit: 1, cursor });
    expect(second).toMatchObject({ ok: true, value: { sort: "newest", offset: 1, books: [{ id: alice.id }] } });
  });

  it("continues it with the same sort repeated", async () => {
    const server = addedShelf();
    const first = await findBooks(over(server), { sort: "newest", limit: 1 });
    const cursor = (first.ok && first.value.nextCursor) || "";
    const second = await findBooks(over(server), { sort: "newest", limit: 1, cursor });
    expect(second).toMatchObject({ ok: true, value: { sort: "newest", offset: 1 } });
  });

  it("refuses a Cursor of the list by title reused with sort newest", async () => {
    const server = pythonShelf();
    const first = await findBooks(over(server), { query: 'tags:"python"', sort: "title", limit: 20 });
    const cursor = (first.ok && first.value.nextCursor) || "";
    const reused = await findBooks(over(server), { query: 'tags:"python"', sort: "newest", limit: 20, cursor });
    expect(reused).toEqual({ ok: false, error: { code: "invalid_cursor", reason: "other_search" } });
  });

  it("refuses a Cursor of the newest-first list reused with sort title", async () => {
    const server = addedShelf();
    const first = await findBooks(over(server), { sort: "newest", limit: 1 });
    const cursor = (first.ok && first.value.nextCursor) || "";
    const reused = await findBooks(over(server), { sort: "title", limit: 1, cursor });
    expect(reused).toEqual({ ok: false, error: { code: "invalid_cursor", reason: "other_search" } });
  });
});

/** A Book with `rating` stars, 0 when unrated. */
const rated = (title: string, rating: number) => aBook({ title, rating });

// #392: any Field Calibre sorts by, named as the query names it.
describe("findBooks sorted by a Calibre Field", () => {
  // In Calibre's default order, by title.
  const alpha = rated("Alpha", 4);
  const beta = rated("Beta", 0);
  const gamma = rated("Gamma", 5);
  const delta = rated("Delta", 4);

  function ratedShelf(): FakeContentServer {
    return new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: [alpha, beta, delta, gamma] },
    });
  }

  it("lists the best rated first, ties by title, an unrated Book last and still counted", async () => {
    const result = await findBooks(over(ratedShelf()), { sort: "-rating", limit: 20 });
    expect(result).toMatchObject({ ok: true, value: { sort: "-rating", total: 4 } });
    expect(result.ok && idsOf(result.value.books)).toEqual([gamma.id, alpha.id, delta.id, beta.id]);
  });

  it("asks the Content Server for the Sort in its parsed form, spaces around a Field dropped", async () => {
    const server = ratedShelf();
    await findBooks(over(server), { sort: " -rating , title ", limit: 20 });
    expect(server.searches).toEqual([
      { libraryId: myBooks.id, query: "", offset: 0, limit: 20, sort: "-rating,title" },
    ]);
  });

  it.each([
    ["an empty Field", "rating,,title", "empty_field"],
    ["a fourth Field", "rating,series,pubdate,title", "too_many_fields"],
  ])("refuses %s as invalid_input before any request", async (_title, sort, reason) => {
    const server = ratedShelf();
    const result = await findBooks(over(server), { sort, limit: 20 });
    expect(result).toEqual({ ok: false, error: { code: "invalid_input", reason, sort } });
    expect(server.searches).toEqual([]);
  });

  it("refuses a Field Calibre cannot sort by as invalid_input, in the Library it searched", async () => {
    const result = await findBooks(over(ratedShelf()), { sort: "-published", limit: 20 });
    expect(result).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "unknown_field", sort: "-published", libraryId: myBooks.id },
    });
  });

  it("continues a Sort from its Cursor, repeated with other spaces or not at all", async () => {
    const server = ratedShelf();
    const first = await findBooks(over(server), { sort: "-rating, title", limit: 2 });
    const cursor = (first.ok && first.value.nextCursor) || "";
    const repeated = await findBooks(over(server), { sort: "-rating,title", limit: 2, cursor });
    const omitted = await findBooks(over(server), { limit: 2, cursor });
    for (const next of [repeated, omitted]) {
      expect(next).toMatchObject({ ok: true, value: { sort: "-rating,title", offset: 2 } });
    }
  });

  it("refuses a Cursor reused with another Sort, -timestamp included for a newest one", async () => {
    const server = ratedShelf();
    const rating = await findBooks(over(server), { sort: "-rating", limit: 2 });
    const newest = await findBooks(over(server), { sort: "newest", limit: 2 });
    const refused = { ok: false, error: { code: "invalid_cursor", reason: "other_search" } };
    const ratingCursor = (rating.ok && rating.value.nextCursor) || "";
    const newestCursor = (newest.ok && newest.value.nextCursor) || "";
    expect(await findBooks(over(server), { sort: "rating", limit: 2, cursor: ratingCursor })).toEqual(refused);
    expect(await findBooks(over(server), { sort: "-timestamp", limit: 2, cursor: newestCursor })).toEqual(refused);
  });
});

const fantasyShelf = (): FakeContentServer =>
  new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: [aBook({ id: 1 })] },
    matches: { [myBooks.id]: { "genre:fantasy or tags:fantasy": [1] } },
    customColumns: { [myBooks.id]: [{ key: "#shelf", datatype: "text", name: "Shelf" }] },
  });

const findAll = async (server: FakeContentServer, query: string) => {
  const result = await findBooks(over(server), { query, limit: 20 });
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
};

describe("findBooks: a word that names no Field (#464)", () => {
  it("reads no search terms for an expression of standard terms only", async () => {
    const server = fantasyShelf();
    expect((await findAll(server, "tags:fantasy and pubdate:>2020")).hints).toEqual([]);
    expect(server.searchTermCalls).toEqual([]);
  });

  it("reads the Library's search terms once for #shelf, and knows the custom column", async () => {
    const server = fantasyShelf();
    expect((await findAll(server, "#shelf:read or #shelf:owned")).hints).toEqual([]);
    expect(server.searchTermCalls).toEqual(["My_Books"]);
  });

  it("hints a word that names no Field, beside the Books found", async () => {
    const server = fantasyShelf();
    const found = await findAll(server, "genre:fantasy or tags:fantasy");
    expect(found.total).toBe(1);
    expect(found.hints).toEqual([expect.stringMatching(/^`genre:` is not a Field .* Nearest: tags:\.$/)]);
    expect(server.searches.map((s) => s.query)).toEqual(["genre:fantasy or tags:fantasy"]);
  });

  it("gives the page without the hint when the read of the search terms fails", async () => {
    const server = fantasyShelf();
    server.failSearchTermsWith({ code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 1 });
    const found = await findAll(server, "genre:fantasy or tags:fantasy");
    expect(found).toMatchObject({ total: 1, hints: [] });
    expect(found.books).toHaveLength(1);
  });
});

// #465: Calibre's parser takes the backslash of \( and \) before a regex sees them, so a regex written
// as Python writes it is sent with them escaped again (ADR-0042).
describe("findBooks with a regex written as Python writes it (#465)", () => {
  const QUERY = String.raw`tags:"~^scanned \(no text\)$"`;
  const SENT = String.raw`tags:"~^scanned \\(no text\\)$"`;
  const scanned = [aBook({ title: "Scan 1" }), aBook({ title: "Scan 2" })];

  /** Only the expression with the parentheses escaped again finds the two scanned Books. */
  const scannedShelf = (): FakeContentServer =>
    new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: scanned },
      matches: { [myBooks.id]: { [SENT]: idsOf(scanned) } },
    });

  it("sends the regex with its parentheses escaped again, keeps the agent's query and names the one sent", async () => {
    const server = scannedShelf();
    const result = await findBooks(over(server), { query: QUERY, limit: 20 });
    expect(result).toMatchObject({ ok: true, value: { query: QUERY, sentQuery: SENT, total: 2 } });
    expect(server.searches.map((s) => s.query)).toEqual([SENT]);
  });

  it("sends the same expression for the next page, through a Cursor for the agent's query", async () => {
    const server = scannedShelf();
    const first = await findBooks(over(server), { query: QUERY, limit: 1 });
    const cursor = (first.ok && first.value.nextCursor) || "";
    const second = await findBooks(over(server), { query: QUERY, limit: 1, cursor });
    expect(second).toMatchObject({ ok: true, value: { offset: 1, query: QUERY, sentQuery: SENT } });
    expect(server.searches.map((s) => s.query)).toEqual([SENT, SENT]);
  });

  it("sends a regex written as Calibre's manual writes it unchanged", async () => {
    const server = scannedShelf();
    const result = await findBooks(over(server), { query: SENT, limit: 20 });
    expect(result).toMatchObject({ ok: true, value: { query: SENT, sentQuery: null, total: 2 } });
  });
});

describe("findBooks: a doubled backslash inside a super-quoted regex (#465)", () => {
  const SUPER_QUOTED = String.raw`tags:"""~^scanned \\(no text\\)$"""`;
  const ONE_BACKSLASH = /one backslash is enough/;

  it("hints that one backslash is enough when it finds no Book, and sends the value unchanged", async () => {
    const server = fantasyShelf();
    const found = await findAll(server, SUPER_QUOTED);
    expect(found).toMatchObject({ total: 0, sentQuery: null, hints: [expect.stringMatching(ONE_BACKSLASH)] });
    expect(server.searches.map((s) => s.query)).toEqual([SUPER_QUOTED]);
  });

  it("gives no such hint when the search finds Books", async () => {
    const server = new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: [aBook({ id: 1 })] },
      matches: { [myBooks.id]: { [SUPER_QUOTED]: [1] } },
    });
    expect((await findAll(server, SUPER_QUOTED)).hints).toEqual([]);
  });

  it.each([
    ["a super-quoted value that is no regex", String.raw`comments:"""a \\ b"""`],
    ["a super-quoted regex with one backslash", String.raw`tags:"""~^scanned \(no text\)$"""`],
    ["a quoted regex with a doubled backslash", String.raw`tags:"~^\\(x\\)$"`],
  ])("gives no such hint for %s", async (_, query) => {
    expect((await findAll(fantasyShelf(), query)).hints).toEqual([]);
  });

  it("puts it third, after the unclosed quote and the word that names no Field", async () => {
    const found = await findAll(fantasyShelf(), String.raw`genre:x or tags:"""~\\(a\\)""" or "b`);
    expect(found.hints).toEqual([
      expect.stringMatching(/unclosed quote/),
      expect.stringMatching(/^`genre:` is not a Field/),
      expect.stringMatching(ONE_BACKSLASH),
    ]);
  });
});
