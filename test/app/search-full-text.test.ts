// Use-case seam: Calibre full-text search over FakeContentServer (issue #19): hits with repaired
// snippets, full-text search off, no match, a limit, and a snippet call that stalls.
import { describe, expect, it } from "vitest";
import { createSnowballStemmer } from "../../src/adapters/matching/snowball-stemmer.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { searchFullText, type SearchFullTextRequest } from "../../src/app/search-full-text.js";
import { untrustedFence } from "../../src/domain/book-text/untrusted-fence.js";
import { formatFullTextHits } from "../../src/domain/full-text/full-text-hits.js";
import { templateSearchRefused } from "../../src/domain/content-server/content-server-error.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { fakeNonce } from "../fakes/fake-nonce-source.js";
import { ManualClock } from "../fakes/manual-clock.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });

/** Calibre's markers, written as `>>`/`<<` here for reading: `cal()` turns them into the real ones. */
const cal = (s: string): string => s.replaceAll(">>", "\u001c").replaceAll("<<", "\u001e");

// Book 560 of calibre-mcp #308: Calibre's markers sit right of "event sourcing".
const BOOK_560_SHIFTED =
  "…By leveraging mmap to build an event store, coupled with the event sourcing design paradigm which we will >>discuss next<<, modern exchanges can build low-latency microservices inside a server.\n\nEvent sourcing\n\nWe discussed event sourcing in >>the “Digital<< Wallet” chapter. >>Refer to<< that chapter for an in-depth review of event sourcing.\n\nThe concept of event sourcing >>is not<< hard to understand. >>In<<…";
const BOOK_560_FIXED =
  "…By leveraging mmap to build an event store, coupled with the >>event sourcing<< design paradigm which we will discuss next, modern exchanges can build low-latency microservices inside a server.\n\n>>Event sourcing<<\n\nWe discussed >>event sourcing<< in the “Digital Wallet” chapter. Refer to that chapter for an in-depth review of >>event sourcing<<.\n\nThe concept of >>event sourcing<< is not hard to understand. In…";
const BOOK_755_CORRECT = "…we will use >>event sourcing<< to persist the >>Event-Sourced<< Domain Model’s state…";

const QUERY = '"event sourcing"';

const books = [
  aBook({ id: 560, title: "System Design Interview Vol 2", authors: ["Alex Xu", "Sahn Lam"] }),
  aBook({ id: 755, title: "Implementing Domain-Driven Design", authors: ["Vaughn Vernon"] }),
  aBook({ id: 12, title: "Designing Event-Driven Systems", authors: ["Ben Stopford"] }),
];

/** My_Books has full-text search on; three Books match "event sourcing", 560 best. Work has it off. */
function architectureShelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    ftsLibraryIds: [myBooks.id],
    books: { [myBooks.id]: books },
    matches: { [myBooks.id]: { "tags:ddd": [12, 755, 99], "tags:cooking": [] } },
    fullText: {
      [myBooks.id]: {
        [QUERY]: {
          bookIds: [560, 755, 12],
          snippets: { 560: [cal(BOOK_560_SHIFTED)], 755: [cal(BOOK_755_CORRECT)], 12: [] },
        },
      },
    },
    ftsIndexing: { left: 2, total: 900 },
  });
}

const search = (server: FakeContentServer, request: Partial<SearchFullTextRequest> = {}) =>
  searchFullText(
    {
      server,
      libraries: createLibraryResolver({ server }),
      stemmer: createSnowballStemmer(),
      clock: new ManualClock(),
    },
    { query: QUERY, limit: 5, ...request },
  );

describe("searchFullText", () => {
  it("gives the matching Books best first, with snippets whose shifted highlights are repaired", async () => {
    const result = await search(architectureShelf());
    expect(result).toEqual({
      ok: true,
      value: {
        libraryId: "My_Books",
        query: QUERY,
        total: 3,
        books: [
          {
            id: 560,
            title: "System Design Interview Vol 2",
            authors: ["Alex Xu", "Sahn Lam"],
            snippets: [BOOK_560_FIXED],
          },
          {
            id: 755,
            title: "Implementing Domain-Driven Design",
            authors: ["Vaughn Vernon"],
            snippets: [BOOK_755_CORRECT],
          },
          { id: 12, title: "Designing Event-Driven Systems", authors: ["Ben Stopford"], snippets: [] },
        ],
        indexing: { left: 2, total: 900 },
        snippetsStoppedBy: null,
      },
    });
  });

  it("marks event sourcing five times in Book 560 and never discuss next", async () => {
    const result = await search(architectureShelf());
    const snippet = result.ok ? (result.value.books[0]?.snippets?.[0] ?? "") : "";
    expect(snippet.match(/>>event sourcing<</gi)).toHaveLength(5);
    expect(snippet).not.toContain(">>discuss next<<");
  });

  it("gives only the best `limit` Books, with the total of all matches", async () => {
    const result = await search(architectureShelf(), { limit: 2 });
    expect(result.ok && result.value.total).toBe(3);
    expect(result.ok && result.value.books.map((b) => b.id)).toEqual([560, 755]);
  });

  it("asks Calibre for snippets of the shown Books only", async () => {
    const server = architectureShelf();
    server.failSnippetsWith(12, { code: "server_error", retryable: true, url: "http://x", status: 500 });
    const result = await search(server, { limit: 2 });
    expect(result.ok && result.value.snippetsStoppedBy).toBeNull();
  });

  it("answers a query that matches nothing with no Books, not a failure", async () => {
    const result = await search(architectureShelf(), { query: "zzzznomatchzzzz" });
    expect(result).toEqual({
      ok: true,
      value: {
        libraryId: "My_Books",
        query: "zzzznomatchzzzz",
        total: 0,
        books: [],
        indexing: { left: 2, total: 900 },
        snippetsStoppedBy: null,
      },
    });
  });

  it("fails with fts_disabled when the Library has full-text search off", async () => {
    const result = await search(architectureShelf(), { library: "Work" });
    expect(result).toEqual({
      ok: false,
      error: { code: "fts_disabled", retryable: false, url: "http://localhost:8080", libraryId: "Work" },
    });
  });

  it("stops fetching snippets at the first failure and keeps the matches it has", async () => {
    const server = architectureShelf();
    server.failSnippetsWith(755, { code: "timeout", retryable: true, url: "http://x", attempts: 3 });
    const result = await search(server);
    expect(result.ok && result.value.books.map((b) => [b.id, b.snippets])).toEqual([
      [560, [BOOK_560_FIXED]],
      [755, null],
      [12, null],
    ]);
    expect(result.ok && result.value.snippetsStoppedBy).toBe("timeout");
  });

  // The Old server cached "disabled" per Library; this one keeps no state between calls.
  it("does not report the Library as disabled on the call after a timed-out one", async () => {
    const server = architectureShelf();
    const timeout = { code: "timeout", retryable: true, url: "http://x", attempts: 3 } as const;
    server.failFullTextWith(timeout);
    expect(await search(server)).toEqual({ ok: false, error: { ...timeout, libraryId: "My_Books" } });
    server.recover();
    const next = await search(server);
    expect(next.ok && next.value.books.map((b) => b.id)).toEqual([560, 755, 12]);
  });

  it("passes a query Calibre cannot parse back as invalid_query", async () => {
    const server = architectureShelf();
    const invalid = {
      code: "invalid_query",
      retryable: false,
      url: "http://x",
      query: "a AND",
      reason: "syntax",
    } as const;
    server.failFullTextWith(invalid);
    expect(await search(server, { query: "a AND" })).toEqual({
      ok: false,
      error: { ...invalid, libraryId: "My_Books" },
    });
  });

  it("fails with library_not_found for a Library the server does not serve", async () => {
    const result = await search(architectureShelf(), { library: "Nope" });
    expect(result).toMatchObject({ ok: false, error: { code: "library_not_found" } });
  });
});

/** The text of a successful search, line by line. */
function linesOf(result: Awaited<ReturnType<typeof search>>): string[] {
  return result.ok ? formatFullTextHits(result.value, untrustedFence(fakeNonce(1))).split("\n") : [];
}

describe("searchFullText within a Search expression (#467)", () => {
  it("searches only the Books it selects, best first, with no count search", async () => {
    const server = architectureShelf();
    const result = await search(server, { within: "tags:ddd" });
    expect(result.ok && [result.value.total, result.value.books.map((b) => b.id)]).toEqual([2, [755, 12]]);
    expect(linesOf(result)[0]).toBe(
      '2 Books matching "event sourcing" within tags:ddd in Library My_Books (Calibre full-text search).',
    );
    expect(server.searches).toEqual([]);
  });

  it("says it selects no Book, after one count search", async () => {
    const server = architectureShelf();
    const result = await search(server, { within: "tags:cooking" });
    expect(server.searches).toEqual([{ libraryId: "My_Books", query: "tags:cooking", offset: 0, limit: 0 }]);
    expect(linesOf(result)).toContain(
      "`within` selects 0 Books in Library My_Books: check it with calibre_find_books.",
    );
  });

  it("says how many Books it searched when it selects some and none matches", async () => {
    const server = architectureShelf();
    const result = await search(server, { query: "zzzznomatchzzzz", within: "tags:ddd" });
    expect(server.searches).toEqual([{ libraryId: "My_Books", query: "tags:ddd", offset: 0, limit: 0 }]);
    expect(linesOf(result)).toContain("3 Books searched; none mentions zzzznomatchzzzz.");
    expect(linesOf(result).join("\n")).not.toContain("selects 0 Books");
  });

  it("makes no count search for no match without it", async () => {
    const server = architectureShelf();
    await search(server, { query: "zzzznomatchzzzz" });
    expect(server.searches).toEqual([]);
  });

  it("takes a blank one as not given", async () => {
    const server = architectureShelf();
    const result = await search(server, { within: "  " });
    expect(result.ok && [result.value.total, result.value.within]).toEqual([3, undefined]);
    expect(linesOf(result)[0]).not.toContain("within");
  });

  it("refuses template: in it with the refusal of a search, and no search", async () => {
    const server = architectureShelf();
    const within = "template:x";
    const result = await search(server, { within });
    expect(result).toEqual({
      ok: false,
      error: { ...templateSearchRefused("http://localhost:8080", within), libraryId: "My_Books" },
    });
    expect(server.searches).toEqual([]);
  });

  it("keeps the empty result, with neither line, when the count search fails", async () => {
    const server = architectureShelf();
    server.failSearchWith({ code: "timeout", retryable: true, url: "http://x", attempts: 3 });
    const result = await search(server, { within: "tags:cooking" });
    expect(result.ok && [result.value.total, result.value.within]).toEqual([0, "tags:cooking"]);
    expect(linesOf(result).join("\n")).not.toMatch(/selects|searched/);
  });
});

// #237: Calibre matches an identifier as text, so an ISBN goes in both forms, as calibre_find_books sends it.
describe("searchFullText within an ISBN (#467)", () => {
  const BOTH = "(identifiers:isbn:9780321127426 or identifiers:isbn:0321127420)";

  /** The fake cannot evaluate Calibre's search: only the expression with both forms selects Book 755. */
  function isbnShelf(): FakeContentServer {
    return new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      ftsLibraryIds: [myBooks.id],
      books: { [myBooks.id]: books },
      matches: { [myBooks.id]: { [BOTH]: [755] } },
      fullText: { [myBooks.id]: { [QUERY]: { bookIds: [560, 755] } } },
    });
  }

  it("selects by both forms and shows it as written", async () => {
    const result = await search(isbnShelf(), { within: "isbn:0321127420" });
    expect(result.ok && [result.value.within, result.value.books.map((b) => b.id)]).toEqual(["isbn:0321127420", [755]]);
  });

  it("counts by both forms when nothing matches", async () => {
    const server = isbnShelf();
    const result = await search(server, { query: "zzzznomatchzzzz", within: "isbn:0321127420" });
    expect(server.searches.map((s) => s.query)).toEqual([BOTH]);
    expect(linesOf(result)).toContain("1 Book searched; none mentions zzzznomatchzzzz.");
  });

  it("quotes it as written when Calibre cannot parse it", async () => {
    const within = "isbn:0321127420 and (";
    expect(await search(isbnShelf(), { within })).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "unparsable_within", within, libraryId: "My_Books" },
    });
  });
});

// #468: `within` follows the rules of every Search expression sent to Calibre (ADR-0042): the
// unknown-Field hint of #464 and the regex rewrite of #465, from the same module.
describe("searchFullText: within as a Search expression gets the Search hints and the regex rewrite (#468)", () => {
  const REGEX = String.raw`tags:"~^scanned \(no text\)$"`;
  const SENT = String.raw`tags:"~^scanned \\(no text\\)$"`;
  const UNKNOWN_YEAR = /^`year:` is not a Field .* Nearest: pubdate:/;

  /** Only the expression with the parentheses escaped again selects Book 755. */
  function scannedShelf(): FakeContentServer {
    return new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      ftsLibraryIds: [myBooks.id],
      books: { [myBooks.id]: books },
      matches: { [myBooks.id]: { [SENT]: [755], "year:2020": [], "year:2020 or tags:ddd": [755] } },
      fullText: { [myBooks.id]: { [QUERY]: { bookIds: [560, 755] } } },
    });
  }

  it("sends a regex as the restriction with its parentheses escaped again and names the one sent", async () => {
    const result = await search(scannedShelf(), { within: REGEX });
    expect(result).toMatchObject({ ok: true, value: { within: REGEX, sentWithin: SENT, total: 1 } });
    expect(linesOf(result)[1]).toBe(
      `\`within\` sent to Calibre as ${SENT}, so a regex keeps the backslash Calibre's parser takes from ${String.raw`\( and \)`}.`,
    );
  });

  it("counts by the rewritten expression when nothing matches", async () => {
    const server = scannedShelf();
    await search(server, { query: "zzzznomatchzzzz", within: REGEX });
    expect(server.searches.map((s) => s.query)).toEqual([SENT]);
  });

  it("names no sent expression when it went as written", async () => {
    const result = await search(architectureShelf(), { within: "tags:ddd" });
    expect(result).toMatchObject({ ok: true, value: { sentWithin: null, hints: [] } });
  });

  it("gives the unknown-Field hint when Books match", async () => {
    const server = scannedShelf();
    const result = await search(server, { within: "year:2020 or tags:ddd" });
    expect(result.ok && result.value.hints).toEqual([expect.stringMatching(UNKNOWN_YEAR)]);
    expect(linesOf(result)).toContainEqual(expect.stringMatching(UNKNOWN_YEAR));
    expect(server.searchTermCalls).toEqual(["My_Books"]);
  });

  it("gives the unknown-Field hint when no Book matches", async () => {
    const result = await search(scannedShelf(), { within: "year:2020" });
    expect(result).toMatchObject({ ok: true, value: { total: 0, hints: [expect.stringMatching(UNKNOWN_YEAR)] } });
  });

  it("reads no Library terms for standard terms or without it", async () => {
    const server = architectureShelf();
    await search(server, { within: "tags:ddd" });
    await search(server);
    expect(server.searchTermCalls).toEqual([]);
  });

  it("hints that one backslash is enough in a super-quoted regex that selects no Book", async () => {
    const within = String.raw`tags:"""~^scanned \\(no text\\)$"""`;
    const result = await search(scannedShelf(), { within });
    expect(result).toMatchObject({
      ok: true,
      value: { sentWithin: null, hints: [expect.stringMatching(/one backslash is enough/)] },
    });
  });

  it("gives no backslash hint when the super-quoted regex selects Books that do not mention the query", async () => {
    const within = String.raw`tags:"""~^scanned \\(no text\\)$"""`;
    const server = new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      ftsLibraryIds: [myBooks.id],
      books: { [myBooks.id]: books },
      matches: { [myBooks.id]: { [within]: [755] } },
    });
    const result = await search(server, { query: "zzzznomatchzzzz", within });
    expect(result).toMatchObject({ ok: true, value: { total: 0, withinSelects: 1, hints: [] } });
  });

  it("gives no filler-words hint: within is a metadata expression the agent chose", async () => {
    const result = await search(architectureShelf(), { within: "books about ddd" });
    expect(result.ok && result.value.hints).toEqual([]);
  });
});
