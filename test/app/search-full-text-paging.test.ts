// Use-case seam: calibre_search_full_text pages through every matching Book with a Cursor (#447):
// snippets for the shown page only, `limit: 0` as a count, a time budget for a page's snippets, a
// changed match list noticed, and a Cursor that continues its own search and no other.
import { describe, expect, it } from "vitest";
import { createSnowballStemmer } from "../../src/adapters/matching/snowball-stemmer.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import {
  searchFullText,
  type SearchFullTextPorts,
  type SearchFullTextRequest,
} from "../../src/app/search-full-text.js";
import { FULL_TEXT_SNIPPET_BUDGET_MS } from "../../src/domain/full-text/full-text-hits.js";
import { encodeNoteCursor } from "../../src/domain/notes/note-cursor.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });

/** Calibre's markers, written as `>>`/`<<` here for reading. */
const cal = (s: string): string => s.replaceAll(">>", "\u001c").replaceAll("<<", "\u001e");

const QUERY = "darcy";

/** Book ids 101 to 100 + count, best match first. */
const idsOf = (count: number): number[] => Array.from({ length: count }, (_, i) => 101 + i);
const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** My_Books has full-text search on and `count` Books matching darcy, 101 best; tags:ddd holds the first 15. */
function shelf(count = 25): FakeContentServer {
  const ids = idsOf(count);
  return new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    ftsLibraryIds: [myBooks.id],
    books: { [myBooks.id]: ids.map((id) => aBook({ id, title: `Book ${id}`, authors: ["Jane Austen"] })) },
    matches: { [myBooks.id]: { "tags:ddd": ids.slice(0, 15), "tags:cooking": [] } },
    fullText: {
      [myBooks.id]: {
        [QUERY]: {
          bookIds: ids,
          snippets: Object.fromEntries(ids.map((id) => [id, [cal(`…and >>Darcy<< in Book ${id}…`)]])),
        },
      },
    },
    ftsIndexing: { left: 0, total: count },
  });
}

/** A run of searches over `server`: the Books Calibre was asked snippets of, and a clock the snippets cost time on. */
function session(server: FakeContentServer, snippetCostMs = 0) {
  const snippetRequests: number[] = [];
  let time = 1_000_000;
  const ports: SearchFullTextPorts = {
    server: {
      ftsSearch: (library, query, within) => server.ftsSearch(library, query, within),
      ftsSnippets: (library, bookId, query) => {
        snippetRequests.push(bookId);
        time += snippetCostMs;
        return server.ftsSnippets(library, bookId, query);
      },
      search: (library, query, page) => server.search(library, query, page),
      searchTerms: (library) => server.searchTerms(library),
      bookSummaries: (library, ids) => server.bookSummaries(library, ids),
    },
    libraries: createLibraryResolver({ server }),
    stemmer: createSnowballStemmer(),
    clock: { now: () => time },
  };
  const search = (request: Partial<SearchFullTextRequest>) => searchFullText(ports, { limit: 10, ...request });
  return { search, snippetRequests };
}

type Search = ReturnType<typeof session>["search"];

/** The page a search gave; a failure fails the test. */
async function pageOf(search: Search, request: Partial<SearchFullTextRequest>) {
  const result = await search(request);
  if (!result.ok) throw new Error(`the search failed: ${JSON.stringify(result.error)}`);
  return result.value;
}

describe("searchFullText pages (#447)", () => {
  it("gives 25 Books as 10, 10 and 5, each page with the Cursor of the next and none after the last", async () => {
    const { search } = session(shelf(25));
    const first = await pageOf(search, { query: QUERY });
    const second = await pageOf(search, { cursor: first.nextCursor });
    const third = await pageOf(search, { cursor: second.nextCursor });
    expect([first, second, third].map((page) => page.books.map((b) => b.id))).toEqual([
      range(101, 110),
      range(111, 120),
      range(121, 125),
    ]);
    expect([first, second, third].map((page) => [page.total, page.offset, typeof page.nextCursor])).toEqual([
      [25, undefined, "string"],
      [25, 10, "string"],
      [25, 20, "undefined"],
    ]);
  });

  it("asks Calibre for the snippets of the shown Books only, each Book once over the walk", async () => {
    const { search, snippetRequests } = session(shelf(25));
    const first = await pageOf(search, { query: QUERY });
    expect(snippetRequests).toEqual(range(101, 110));
    const second = await pageOf(search, { cursor: first.nextCursor });
    await pageOf(search, { cursor: second.nextCursor });
    expect(snippetRequests).toEqual(idsOf(25));
  });

  it("shows the snippets of the Books of a later page", async () => {
    const { search } = session(shelf(25));
    const first = await pageOf(search, { query: QUERY });
    const second = await pageOf(search, { cursor: first.nextCursor });
    expect(second.books[0]).toEqual({
      id: 111,
      title: "Book 111",
      authors: ["Jane Austen"],
      snippets: ["…and >>Darcy<< in Book 111…"],
    });
  });

  it("continues with the same query and Library repeated, or with a blank query", async () => {
    const { search } = session(shelf(25));
    const first = await pageOf(search, { query: QUERY });
    for (const repeated of [{ query: QUERY }, { query: "" }, { query: QUERY, library: "My Books" }]) {
      const second = await pageOf(search, { ...repeated, cursor: first.nextCursor });
      expect(second.books.map((b) => b.id)).toEqual(range(111, 120));
    }
  });

  it("holds `within` as written in the Cursor, so a later page needs no repeat of it", async () => {
    const { search } = session(shelf(25));
    const first = await pageOf(search, { query: QUERY, within: "tags:ddd" });
    expect([first.total, first.within, first.books.map((b) => b.id)]).toEqual([15, "tags:ddd", range(101, 110)]);
    const second = await pageOf(search, { cursor: first.nextCursor });
    expect([second.total, second.within, second.books.map((b) => b.id), second.nextCursor]).toEqual([
      15,
      "tags:ddd",
      range(111, 115),
      undefined,
    ]);
    const repeated = await pageOf(search, { cursor: first.nextCursor, within: "tags:ddd" });
    expect(repeated.books.map((b) => b.id)).toEqual(range(111, 115));
  });
});

describe("searchFullText with limit 0 (#447)", () => {
  it("gives only the count: no Book, no snippet request, no Cursor", async () => {
    const { search, snippetRequests } = session(shelf(25));
    const counted = await pageOf(search, { query: QUERY, limit: 0 });
    expect([counted.total, counted.books, counted.nextCursor, counted.snippetsStoppedBy]).toEqual([
      25,
      [],
      undefined,
      null,
    ]);
    expect(snippetRequests).toEqual([]);
  });
});

describe("the time budget of a page's snippets (#447)", () => {
  it("is 30 seconds", () => {
    expect(FULL_TEXT_SNIPPET_BUDGET_MS).toBe(30_000);
  });

  // each snippet request costs 0.4 of the budget: the Books after the third find it spent
  it("lists the Books after the spent budget without snippets, and says why", async () => {
    const { search, snippetRequests } = session(shelf(25), FULL_TEXT_SNIPPET_BUDGET_MS * 0.4);
    const page = await pageOf(search, { query: QUERY });
    expect(page.books.map((b) => [b.id, b.snippets === null])).toEqual([
      [101, false],
      [102, false],
      [103, false],
      ...range(104, 110).map((id) => [id, true]),
    ]);
    expect(page.snippetsStoppedBy).toBe("time_budget");
    expect(snippetRequests).toEqual(range(101, 103));
  });

  it("still shows the page's Books, so its Cursor goes on after them", async () => {
    const { search } = session(shelf(25), FULL_TEXT_SNIPPET_BUDGET_MS * 0.4);
    const first = await pageOf(search, { query: QUERY });
    const second = await pageOf(search, { cursor: first.nextCursor });
    expect(second.books.map((b) => b.id)).toEqual(range(111, 120));
  });

  it("starts the budget again on each page", async () => {
    const { search } = session(shelf(25), FULL_TEXT_SNIPPET_BUDGET_MS * 0.4);
    const first = await pageOf(search, { query: QUERY });
    const second = await pageOf(search, { cursor: first.nextCursor });
    expect(second.books.filter((b) => b.snippets !== null).map((b) => b.id)).toEqual(range(111, 113));
  });

  it("does not stop a page whose snippets come in time", async () => {
    const { search } = session(shelf(25), FULL_TEXT_SNIPPET_BUDGET_MS * 0.05);
    const page = await pageOf(search, { query: QUERY });
    expect([page.snippetsStoppedBy, page.books.filter((b) => b.snippets === null)]).toEqual([null, []]);
  });
});

describe("a match list that changed between pages (#447)", () => {
  it("shows the page and says how many Books matched on the page before", async () => {
    const first = await pageOf(session(shelf(25)).search, { query: QUERY });
    const page = await pageOf(session(shelf(24)).search, { cursor: first.nextCursor });
    expect([page.previousTotal, page.total, page.books.map((b) => b.id)]).toEqual([25, 24, range(111, 120)]);
  });

  it("says nothing when the total is the same", async () => {
    const { search } = session(shelf(25));
    const first = await pageOf(search, { query: QUERY });
    const second = await pageOf(search, { cursor: first.nextCursor });
    expect(second.previousTotal).toBeUndefined();
  });

  it("gives an empty last page, with the earlier total, when the offset is past the new total", async () => {
    const { search } = session(shelf(25));
    const first = await pageOf(search, { query: QUERY });
    const second = await pageOf(search, { cursor: first.nextCursor });
    const { search: shorter, snippetRequests } = session(shelf(15));
    const page = await pageOf(shorter, { cursor: second.nextCursor });
    expect([page.books, page.nextCursor, page.total, page.offset, page.previousTotal]).toEqual([
      [],
      undefined,
      15,
      20,
      25,
    ]);
    expect(snippetRequests).toEqual([]);
  });
});

describe("a Cursor given to the wrong call (#447)", () => {
  const otherSearch = { ok: false, error: { code: "invalid_cursor", reason: "other_search" } };

  it.each<[string, Partial<SearchFullTextRequest>]>([
    ["another query", { query: "pride" }],
    ["another within", { within: "tags:cooking" }],
    ["another Library", { library: "Work" }],
  ])("is refused as another search when the call repeats %s", async (_title, repeated) => {
    const { search } = session(shelf(25));
    const first = await pageOf(search, { query: QUERY });
    expect(await search({ ...repeated, cursor: first.nextCursor })).toEqual(otherSearch);
  });

  it("is refused as another search when it holds no within and the call gives one", async () => {
    const { search } = session(shelf(25));
    const first = await pageOf(search, { query: QUERY });
    expect(await search({ within: "tags:ddd", cursor: first.nextCursor })).toEqual(otherSearch);
  });

  it("is refused naming the tool that issued it", async () => {
    const { search } = session(shelf(25));
    const notes = encodeNoteCursor({ libraryId: "My_Books", query: QUERY, offset: 3 });
    expect(await search({ cursor: notes })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_tool", tool: "calibre_search_notes" },
    });
  });

  it("is refused as unreadable when this server did not issue it", async () => {
    const { search } = session(shelf(25));
    expect(await search({ cursor: "not-a-cursor" })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "unreadable" },
    });
  });
});

describe("a call with neither a query nor a Cursor (#447)", () => {
  it("is refused as invalid_input, before any request for snippets", async () => {
    const { search, snippetRequests } = session(shelf(25));
    expect(await search({ query: " " })).toEqual({ ok: false, error: { code: "invalid_input", reason: "no_query" } });
    expect(snippetRequests).toEqual([]);
  });
});

describe("searchFullText with limit 0 and a Cursor (#447)", () => {
  it("gives the count, not a page past the end: no Book, no offset, no snippet request", async () => {
    const { search, snippetRequests } = session(shelf(25));
    const first = await pageOf(search, { query: QUERY });
    const counted = await pageOf(search, { cursor: first.nextCursor, limit: 0 });
    expect([counted.total, counted.books, counted.offset, counted.nextCursor]).toEqual([25, [], undefined, undefined]);
    expect(snippetRequests).toEqual(range(101, 110));
  });
});

describe("the edges of the snippet time budget (#447)", () => {
  it("is spent when a page has used exactly the budget", async () => {
    const { search, snippetRequests } = session(shelf(25), FULL_TEXT_SNIPPET_BUDGET_MS / 2);
    const page = await pageOf(search, { query: QUERY });
    expect([snippetRequests, page.snippetsStoppedBy]).toEqual([range(101, 102), "time_budget"]);
  });

  it("keeps Calibre's failure as the cause when the budget is spent after it", async () => {
    const server = shelf(25);
    server.failSnippetsWith(102, { code: "timeout", retryable: true, url: "http://x", attempts: 3 });
    const { search } = session(server, FULL_TEXT_SNIPPET_BUDGET_MS * 0.6);
    const page = await pageOf(search, { query: QUERY });
    expect([page.snippetsStoppedBy, page.books.filter((b) => b.snippets !== null).map((b) => b.id)]).toEqual([
      "timeout",
      [101],
    ]);
  });
});
