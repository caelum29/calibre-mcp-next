// Use-case seam: the ISBN Metadata checks of calibre_check_metadata over FakeContentServer (#456):
// which Books each check lists, counts over the whole run, the cap, a query or book_ids selection,
// pages continued by a Cursor, and a Cursor reused with other arguments refused.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkMetadata, type CheckMetadataRequest } from "../../src/app/check-metadata.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { Book } from "../../src/domain/book/book.js";
import { isValidIsbn13, toIsbn10 } from "../../src/domain/book/isbn.js";
import { MAX_CHECKED_BOOKS, type MetadataCheckRun } from "../../src/domain/curation/check-run.js";
import type { MetadataIssue } from "../../src/domain/curation/metadata-check.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeTextExtractor } from "../fakes/fake-text-extractor.js";
import { ISBN_CHECKS } from "../fakes/field-shelf.js";
import { ManualClock } from "../fakes/manual-clock.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });

/** The use-case's ports over one fake Content Server, with the real LibraryResolver over it. */
const over = (server: FakeContentServer, writeEnabled = true) => ({
  server,
  libraries: createLibraryResolver({ server }),
  extractor: new FakeTextExtractor(),
  clock: new ManualClock(),
  settings: { writeEnabled },
});

function serving(books: Book[], matches: Record<string, number[]> = {}): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: books, [work.id]: [aBook()] },
    matches: { [myBooks.id]: matches },
  });
}

async function run(server: FakeContentServer, request: Partial<CheckMetadataRequest> = {}): Promise<MetadataCheckRun> {
  // #458: these bare Books fail the checks of plain Fields too, so a new run asks for the ISBN ones
  const checks = request.cursor === undefined ? ISBN_CHECKS : undefined;
  const result = await checkMetadata(over(server), { limit: 50, checks, ...request });
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const lineOf = ({ bookId, check }: MetadataIssue) => `${check} ${bookId}`;

/** A shelf with every ISBN case: none, blank, other identifiers only, valid 13, ISBN-10, hyphens, spaces, bad checksums. */
function isbnShelf() {
  const none = aBook({ title: "No identifiers" });
  const blank = aBook({ title: "Blank ISBN", identifiers: { isbn: "  " } });
  const amazonOnly = aBook({ title: "Amazon only", identifiers: { amazon: "0132350882" } });
  const good = aBook({ title: "Clean Code", identifiers: { isbn: "9780132350884" } });
  const isbn10 = aBook({ title: "Clean Code, ISBN-10", identifiers: { isbn: "0132350882" } });
  const isbn10x = aBook({ title: "ISBN-10 ending in X", identifiers: { isbn: "080442957X" } });
  const hyphens = aBook({ title: "Hyphenated", identifiers: { isbn: "978-0-13-235088-4" } });
  const spaces = aBook({ title: "Spaced", identifiers: { isbn: "978 0 13 235088 4" } });
  const bad10 = aBook({ title: "Typo in ISBN-10", identifiers: { isbn: "0132350883" } });
  const bad13 = aBook({ title: "Typo in ISBN-13", identifiers: { isbn: "9780132350885" } });
  const books = { none, blank, amazonOnly, good, isbn10, isbn10x, hyphens, spaces, bad10, bad13 };
  return { books, server: serving(Object.values(books)) };
}

describe("checkMetadata: the ISBN checks", () => {
  it("lists each Book under the check it fails, sorted by check, then book id", async () => {
    const { books: b, server } = isbnShelf();
    const result = await run(server);
    expect(result.issues.map(lineOf)).toEqual([
      `no_isbn ${b.none.id}`,
      `no_isbn ${b.blank.id}`,
      `no_isbn ${b.amazonOnly.id}`,
      `isbn_invalid ${b.bad10.id}`,
      `isbn_invalid ${b.bad13.id}`,
      `isbn_not_13 ${b.isbn10.id}`,
      `isbn_not_13 ${b.isbn10x.id}`,
      `isbn_not_13 ${b.hyphens.id}`,
      `isbn_not_13 ${b.spaces.id}`,
    ]);
    expect(result.issues.every((issue) => issue.severity === "warn")).toBe(true);
  });

  it("gives an isbn_not_13 line a calibre_update_book change with the ISBN-13 the server computed", async () => {
    const { books: b, server } = isbnShelf();
    const result = await run(server, { checks: ["isbn_not_13"] });
    const fixOf = (book: Book) => result.issues.find((issue) => issue.bookId === book.id)?.fix;
    expect(fixOf(b.isbn10)).toMatchObject({
      tool: "calibre_update_book",
      changes: { identifiers: { isbn: "9780132350884" } },
    });
    expect(fixOf(b.isbn10x)?.changes).toEqual({ identifiers: { isbn: "9780804429573" } });
    expect(fixOf(b.hyphens)?.changes).toEqual({ identifiers: { isbn: "9780132350884" } });
    expect(fixOf(b.spaces)?.changes).toEqual({ identifiers: { isbn: "9780132350884" } });
    expect(result.issues.find((issue) => issue.bookId === b.isbn10.id)?.message).toContain("0132350882");
  });

  it("only advises on isbn_invalid and no_isbn: the right ISBN is not known", async () => {
    const { books: b, server } = isbnShelf();
    const result = await run(server, { checks: ["isbn_invalid", "no_isbn"] });
    const invalid = result.issues.find((issue) => issue.bookId === b.bad13.id);
    expect(invalid).toMatchObject({ check: "isbn_invalid", fix: { tool: null, changes: null } });
    expect(invalid?.message).toContain("9780132350885");
    expect(invalid?.fix.advice).not.toBe("");
    const missing = result.issues.find((issue) => issue.bookId === b.none.id);
    expect(missing).toMatchObject({ check: "no_isbn", title: "No identifiers", fix: { tool: null, changes: null } });
    expect(missing?.fix.advice).toMatch(/text/i);
  });

  it("puts an ISBN-13 in every isbn_not_13 fix that passes its checksum and maps back to the ISBN-10", async () => {
    const isbn10 = fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 9, maxLength: 9 }).map((digits) => {
      const check = digits.reduce((sum, d, i) => sum + (i + 1) * d, 0) % 11;
      return `${digits.join("")}${check === 10 ? "X" : String(check)}`;
    });
    await fc.assert(
      fc.asyncProperty(isbn10, async (isbn) => {
        const book = aBook({ identifiers: { isbn } });
        const result = await run(serving([book]), { checks: ["isbn_not_13"] });
        const changes = result.issues[0]?.fix.changes;
        const written = changes && "identifiers" in changes ? (changes.identifiers["isbn"] ?? "") : "";
        expect(isValidIsbn13(written)).toBe(true);
        expect(toIsbn10(written)).toBe(isbn);
      }),
      { numRuns: 50 },
    );
  });
});

describe("checkMetadata: counts and checks", () => {
  it("counts every check of the run over the whole run, whatever the page shows", async () => {
    const { server } = isbnShelf();
    const result = await run(server, { limit: 2 });
    expect(result.counts).toEqual([
      { check: "no_isbn", count: 3 },
      { check: "isbn_invalid", count: 2 },
      { check: "isbn_not_13", count: 4 },
    ]);
    expect(result).toMatchObject({ total: 9, booksRead: 10, matched: 10, capped: false, offset: 0 });
    expect(result.issues).toHaveLength(2);
  });

  it("runs only the checks the call names, and counts only those", async () => {
    const { server } = isbnShelf();
    const result = await run(server, { checks: ["no_isbn"] });
    expect(result.checks).toEqual(["no_isbn"]);
    expect(result.counts).toEqual([{ check: "no_isbn", count: 3 }]);
    expect(new Set(result.issues.map((issue) => issue.check))).toEqual(new Set(["no_isbn"]));
  });

  it("counts a check that finds nothing as 0", async () => {
    const result = await run(serving([aBook({ identifiers: { isbn: "9780132350884" } })]));
    expect(result.counts).toEqual([
      { check: "no_isbn", count: 0 },
      { check: "isbn_invalid", count: 0 },
      { check: "isbn_not_13", count: 0 },
    ]);
    expect(result).toMatchObject({ total: 0, issues: [], nextCursor: null, booksRead: 1 });
  });
});

describe("checkMetadata: the selection", () => {
  it("checks only the Books a Calibre query finds", async () => {
    const python = [aBook(), aBook({ identifiers: { isbn: "0132350882" } })];
    const other = [aBook(), aBook()];
    const server = serving([...python, ...other], { 'tags:"python"': python.map((b) => b.id) });
    const result = await run(server, { query: 'tags:"python"' });
    expect(result.issues.map((issue) => issue.bookId)).toEqual(python.map((b) => b.id));
    expect(result).toMatchObject({ query: 'tags:"python"', bookIds: null, matched: 2, booksRead: 2 });
  });

  it("checks only the book_ids given, and names the ones no Book has", async () => {
    const [first, second, third] = [aBook(), aBook(), aBook()];
    const server = serving([first, second, third].flatMap((b) => (b ? [b] : [])));
    const result = await run(server, { bookIds: [third?.id ?? 0, first?.id ?? 0, 99_999] });
    expect(result.issues.map((issue) => issue.bookId)).toEqual([first?.id, third?.id]);
    expect(result).toMatchObject({ booksRead: 2, notFound: [99_999], query: null });
  });

  it("refuses a call that names Books both by query and by book_ids", async () => {
    const result = await checkMetadata(over(serving([aBook()])), { query: "tags:x", bookIds: [1], limit: 50 });
    expect(result).toEqual({ ok: false, error: { code: "invalid_input", reason: "selection_both" } });
  });

  it("checks the Library the call names", async () => {
    const result = await run(serving([aBook({ identifiers: { isbn: "9780132350884" } })]), { library: "Work" });
    expect(result).toMatchObject({ libraryId: "Work", booksRead: 1, total: 1 });
  });

  it(`reads no more than ${MAX_CHECKED_BOOKS} Books, and says the run was capped and how many matched`, async () => {
    const books = Array.from({ length: MAX_CHECKED_BOOKS + 5 }, () => aBook());
    const result = await run(serving(books), { limit: 1 });
    expect(result).toMatchObject({ capped: true, matched: MAX_CHECKED_BOOKS + 5, booksRead: MAX_CHECKED_BOOKS });
    expect(result.counts).toEqual([
      { check: "no_isbn", count: MAX_CHECKED_BOOKS },
      { check: "isbn_invalid", count: 0 },
      { check: "isbn_not_13", count: 0 },
    ]);
  });
});

/** Every page of a run, from its first call, following each Cursor. */
async function walk(
  server: FakeContentServer,
  request: Partial<CheckMetadataRequest> & { limit: number },
): Promise<MetadataCheckRun[]> {
  const pages = [await run(server, request)];
  for (let cursor = pages[0]?.nextCursor; cursor; cursor = pages.at(-1)?.nextCursor) {
    pages.push(await run(server, { limit: request.limit, cursor }));
  }
  return pages;
}

describe("checkMetadata: pages", () => {
  it("continues a run with its Cursor: the next page, the same counts, the same selection", async () => {
    const { server } = isbnShelf();
    const [first, second, ...rest] = await walk(server, { limit: 4, checks: ["no_isbn", "isbn_not_13"] });
    expect(first?.nextCursor).toEqual(expect.any(String));
    expect(second).toMatchObject({ offset: 4, total: 7, counts: first?.counts, checks: ["no_isbn", "isbn_not_13"] });
    expect(rest).toEqual([]);
    expect(second?.nextCursor).toBeNull();
  });

  it("never repeats or skips an issue line across pages", async () => {
    const identifiers = fc.constantFrom<Record<string, string>>(
      {},
      { isbn: "9780132350884" },
      { isbn: "0132350882" },
      { isbn: "978-0-13-235088-4" },
      { isbn: "0132350883" },
    );
    await fc.assert(
      fc.asyncProperty(
        fc.array(identifiers, { maxLength: 40 }),
        fc.integer({ min: 1, max: 12 }),
        async (ids, limit) => {
          const server = serving(ids.map((i) => aBook({ identifiers: i })));
          const whole = await run(server, { limit: 100 });
          const pages = await walk(server, { limit });
          expect(pages.flatMap((page) => page.issues.map(lineOf))).toEqual(whole.issues.map(lineOf));
        },
      ),
      { numRuns: 40 },
    );
  });

  it("refuses a Cursor reused with another query, other book_ids, other checks or another Library", async () => {
    const python = [aBook(), aBook(), aBook()];
    const server = serving(python, { 'tags:"python"': python.map((b) => b.id), 'tags:"go"': [] });
    const first = await run(server, { query: 'tags:"python"', limit: 1 });
    const cursor = first.nextCursor ?? "";
    const otherRun = { ok: false, error: { code: "invalid_cursor", reason: "other_run" } };
    const reuse = (request: Partial<CheckMetadataRequest>) =>
      checkMetadata(over(server), { limit: 1, cursor, ...request });
    expect(await reuse({ query: 'tags:"go"' })).toEqual(otherRun);
    expect(await reuse({ bookIds: [python[0]?.id ?? 0] })).toEqual(otherRun);
    expect(await reuse({ checks: ["isbn_invalid"] })).toEqual(otherRun);
    expect(await reuse({ library: "Work" })).toEqual(otherRun);
  });

  it("continues a Cursor given with the same arguments it came from", async () => {
    const python = [aBook(), aBook(), aBook()];
    const server = serving(python, { 'tags:"python"': python.map((b) => b.id) });
    const request = { query: 'tags:"python"', checks: ["isbn_not_13", "no_isbn"] as const, limit: 1 };
    const first = await run(server, request);
    const second = await run(server, {
      ...request,
      checks: ["no_isbn", "isbn_not_13"],
      cursor: first.nextCursor ?? "",
    });
    expect(second.issues.map((issue) => issue.bookId)).toEqual([python[1]?.id]);
  });

  it("refuses a Cursor this server did not issue", async () => {
    const result = await checkMetadata(over(serving([aBook()])), { limit: 1, cursor: "not-a-cursor" });
    expect(result).toEqual({ ok: false, error: { code: "invalid_cursor", reason: "unreadable" } });
  });
});

describe("checkMetadata: the Write gate", () => {
  it("says whether writes are off, so the fixes come with how to apply them", async () => {
    const book = aBook({ identifiers: { isbn: "0132350882" } });
    const off = await checkMetadata(over(serving([book]), false), { limit: 50, checks: ISBN_CHECKS });
    const on = await checkMetadata(over(serving([book]), true), { limit: 50, checks: ISBN_CHECKS });
    expect(off.ok && off.value.writesOff).toBe(true);
    expect(on.ok && on.value.writesOff).toBe(false);
    expect(off.ok && off.value.issues[0]?.fix.changes).toEqual({ identifiers: { isbn: "9780132350884" } });
  });
});

// #509: the query reaches Calibre as calibre_find_books sends it (ADR-0042), and the run names it.
describe("checkMetadata: the expression sent to Calibre (#509)", () => {
  const REGEX = String.raw`tags:"~^scanned \(no text\)$"`;
  const REGEX_SENT = String.raw`tags:"~^scanned \\(no text\\)$"`;
  const ISBN_SENT = "(identifiers:isbn:9780321127426 or identifiers:isbn:0321127420)";
  const scanned = [aBook(), aBook()];

  it.each([
    ["a Python-style regex", REGEX, REGEX_SENT],
    ["an ISBN", "isbn:0321127420", ISBN_SENT],
    ["both", `${REGEX} or isbn:0321127420`, `${REGEX_SENT} or ${ISBN_SENT}`],
  ])("sends %s rewritten, keeps the agent's query and names the one sent", async (_what, query, sent) => {
    const server = serving(scanned, { [sent]: scanned.map((b) => b.id) });
    const result = await run(server, { query });
    expect(server.searches.map((s) => s.query)).toEqual([sent]);
    expect(result).toMatchObject({ query, sentQuery: sent, matched: 2, booksRead: 2 });
  });

  it("sends the same expression on a continued run, through a Cursor for the agent's query only", async () => {
    const server = serving(scanned, { [REGEX_SENT]: scanned.map((b) => b.id) });
    const first = await run(server, { query: REGEX, limit: 1 });
    const cursor = first.nextCursor ?? "";
    const second = await run(server, { query: REGEX, limit: 1, cursor });
    expect(second).toMatchObject({ offset: 1, query: REGEX, sentQuery: REGEX_SENT });
    expect(server.searches.map((s) => s.query)).toEqual([REGEX_SENT, REGEX_SENT]);
    const other = await checkMetadata(over(server), { query: REGEX_SENT, limit: 1, cursor });
    expect(other).toEqual({ ok: false, error: { code: "invalid_cursor", reason: "other_run" } });
  });

  it("sends one search for a run of more than 100 Books, with the rewritten expression", async () => {
    const many = Array.from({ length: 101 }, () => aBook());
    const server = serving(many, { [REGEX_SENT]: many.map((b) => b.id) });
    const result = await run(server, { query: REGEX, limit: 1 });
    expect(server.searches.map((s) => s.query)).toEqual([REGEX_SENT]);
    expect(result.booksRead).toBe(101);
  });

  it.each([
    ["a query sent as written", { query: 'tags:"python"' }],
    ["a book_ids run", { bookIds: [scanned[0]?.id ?? 0] }],
    ["the whole Library", {}],
  ])("names no sent expression for %s", async (_what, request) => {
    const result = await run(serving(scanned), request);
    expect(result.sentQuery).toBeNull();
  });
});

describe("checkMetadata: the Search hints of its query (#635)", () => {
  const QUERY = "genre:x or tags:python";
  const UNKNOWN_GENRE = /^`genre:` is not a Field .* Nearest: tags:\.$/;
  const SUPER_QUOTED = String.raw`tags:"""~\\(a\\)"""`;

  it("hints a word that names no Field, on every page of the run", async () => {
    const server = serving([aBook({ id: 1 }), aBook({ id: 2 })], { [QUERY]: [1, 2] });
    const hints = [expect.stringMatching(UNKNOWN_GENRE)];
    const first = await run(server, { query: QUERY, limit: 1 });
    expect(first).toMatchObject({ matched: 2, hints });
    expect(await run(server, { cursor: first.nextCursor ?? "", limit: 1 })).toMatchObject({ offset: 1, hints });
  });

  it("hints by how many Books the query finds", async () => {
    const none = serving([aBook({ id: 1 })], { [SUPER_QUOTED]: [] });
    expect(await run(none, { query: SUPER_QUOTED })).toMatchObject({
      hints: [expect.stringMatching(/one backslash is enough/)],
    });
    const one = serving([aBook({ id: 1 })], { [SUPER_QUOTED]: [1] });
    expect(await run(one, { query: SUPER_QUOTED })).toMatchObject({ hints: [] });
  });

  it("gives no filler-word hint, which points at a search of Book text", async () => {
    const server = serving([aBook({ id: 1 })], { "books about python": [1] });
    expect(await run(server, { query: "books about python" })).toMatchObject({ matched: 1, hints: [] });
  });

  it("gives no hints for a run by book_ids", async () => {
    const server = serving([aBook({ id: 1 })]);
    expect(await run(server, { bookIds: [1] })).toMatchObject({ hints: [] });
  });

  it("gives the page without the hint when the read of the search terms fails", async () => {
    const server = serving([aBook({ id: 1 })], { [QUERY]: [1] });
    server.failSearchTermsWith({ code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 1 });
    expect(await run(server, { query: QUERY })).toMatchObject({ matched: 1, hints: [] });
  });
});
