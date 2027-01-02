// Use-case seam (#976): the publication year of each Book a full-text search shows, from one
// summaries read for the page; a failed read leaves the search as it was.
import { describe, expect, it, vi } from "vitest";
import { createSnowballStemmer } from "../../src/adapters/matching/snowball-stemmer.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { searchFullText, type SearchFullTextRequest } from "../../src/app/search-full-text.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { ManualClock } from "../fakes/manual-clock.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

// Book 3 has a local midnight of 1 January 2020 at UTC+2, which is the day calibre_get_book shows.
const books = [
  aBook({ id: 1, published: "1813-01-28T00:00:00+00:00" }),
  aBook({ id: 2 }),
  aBook({ id: 3, published: "2019-12-31T22:00:00+00:00" }),
];

const shelf = (): FakeContentServer =>
  new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    ftsLibraryIds: [myBooks.id],
    books: { [myBooks.id]: books },
    fullText: { [myBooks.id]: { tide: { bookIds: [1, 2, 3], snippets: { 1: ["a"], 2: ["b"], 3: ["c"] } } } },
  });

const search = (server: FakeContentServer, request: Partial<SearchFullTextRequest> = {}) =>
  searchFullText(
    {
      server,
      libraries: createLibraryResolver({ server }),
      stemmer: createSnowballStemmer(),
      clock: new ManualClock(),
    },
    { query: "tide", limit: 5, ...request },
  );

const yearsOf = (result: Awaited<ReturnType<typeof search>>): unknown[] =>
  result.ok ? result.value.books.map((b) => b.publishedYear ?? null) : [];

describe("searchFullText gives each Book its publication year (#976)", () => {
  it("reads the years of the page's Books in one request, none for a Book without a date", async () => {
    const server = shelf();
    const reads = vi.spyOn(server, "bookSummaries");
    expect(yearsOf(await search(server))).toEqual([1813, null, 2020]);
    expect(reads.mock.calls).toEqual([[myBooks.id, [1, 2, 3]]]);
  });

  it("asks only for the Books of the page", async () => {
    const server = shelf();
    const reads = vi.spyOn(server, "bookSummaries");
    await search(server, { limit: 2 });
    expect(reads.mock.calls).toEqual([[myBooks.id, [1, 2]]]);
  });

  it("sends no request for limit 0 or for a page without Books", async () => {
    const server = shelf();
    const reads = vi.spyOn(server, "bookSummaries");
    await search(server, { limit: 0 });
    await search(server, { query: "zzzz" });
    expect(reads).not.toHaveBeenCalled();
  });

  it("keeps the hits, snippets, total and Cursor when the request fails, and says why", async () => {
    const failing = shelf();
    failing.failSummariesWith({ code: "timeout", retryable: true, url: "http://x", attempts: 3 });
    const without = await search(failing, { limit: 2 });
    const withYears = await search(shelf(), { limit: 2 });
    expect(yearsOf(without)).toEqual([null, null]);
    if (!without.ok || !withYears.ok) throw new Error("both searches succeed");
    expect(without.value.yearsFailure).toBe("timeout");
    expect(without.value.total).toBe(3);
    expect(without.value.nextCursor).toBe(withYears.value.nextCursor);
    expect(without.value.books.map((b) => [b.id, b.snippets])).toEqual([
      [1, ["a"]],
      [2, ["b"]],
    ]);
  });
});
