// Use-case seam: pages of one search inside a Book (#148). A Passage Cursor continues the page
// before it, is refused for another Book, Format, mode, query or Library and for a changed Book
// text, and totalCapped says when the total stopped counting at MAX_MATCHES.
import { describe, expect, it } from "vitest";
import { createVmRegexScanner } from "../../src/adapters/matching/vm-regex-scanner.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { searchInBook, type SearchInBookRequest } from "../../src/app/search-in-book.js";
import type { BookPassages } from "../../src/domain/passages/book-passages.js";
import type { Result } from "../../src/domain/kernel/result.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeBookTextSource } from "../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });
// "event 0. event 1. … event 6.": seven matches of "event", nine characters apart
const SEVEN = Array.from({ length: 7 }, (_, i) => `event ${i}.`).join(" ");
const OFFSETS = [0, 9, 18, 27, 36, 45, 54];

function setup() {
  const server = new FakeContentServer({ info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id } });
  const texts = new FakeBookTextSource({
    "My_Books/1": { epub: SEVEN, txt: SEVEN },
    "My_Books/2": { epub: SEVEN },
    "Work/1": { epub: SEVEN },
  });
  const search = (request: Partial<SearchInBookRequest>) =>
    searchInBook(
      { libraries: createLibraryResolver({ server }), texts, scanner: createVmRegexScanner() },
      { id: 1, query: "event", mode: "literal", limit: 3, ...request },
    );
  return { texts, search };
}

const page = (result: Result<BookPassages, unknown>): BookPassages => {
  if (!result.ok) throw new Error(`expected a page, got ${JSON.stringify(result.error)}`);
  return result.value;
};

const offsets = (found: BookPassages): number[] => found.passages.map((p) => p.offset);

describe("searchInBook pages", () => {
  it("gives the next `limit` Passages from the cursor of the page before", async () => {
    const { search } = setup();
    const first = page(await search({}));
    expect([offsets(first), first.first, first.total, first.totalCapped]).toEqual([OFFSETS.slice(0, 3), 1, 7, false]);
    const second = page(await search({ cursor: first.nextCursor ?? "" }));
    expect([offsets(second), second.first]).toEqual([OFFSETS.slice(3, 6), 4]);
  });

  it("lets limit differ between pages and ends with a null nextCursor on the last page", async () => {
    const { search } = setup();
    const first = page(await search({ limit: 5 }));
    const last = page(await search({ limit: 30, cursor: first.nextCursor ?? "" }));
    expect([offsets(last), last.first, last.nextCursor]).toEqual([OFFSETS.slice(5), 6, null]);
  });

  it("has no nextCursor when one page holds every Passage", async () => {
    const { search } = setup();
    expect(page(await search({ limit: 7 })).nextCursor).toBeNull();
  });

  it("takes an omitted library and format from the cursor", async () => {
    const { texts, search } = setup();
    const first = page(await search({ library: "Work", format: "EPUB" }));
    const second = page(await search({ cursor: first.nextCursor ?? "" }));
    expect([second.libraryId, second.format, offsets(second)]).toEqual(["Work", "epub", OFFSETS.slice(3, 6)]);
    expect(texts.requests[1]).toMatchObject({ libraryId: "Work", format: "epub" });
  });

  it("goes on with the cursor's query and Format when the call repeats them blank (#390)", async () => {
    const { search } = setup();
    const first = page(await search({ format: "txt" }));
    const second = page(await search({ query: " ", format: "", cursor: first.nextCursor ?? "" }));
    expect([second.query, second.format, offsets(second)]).toEqual(["event", "txt", OFFSETS.slice(3, 6)]);
  });

  it("accepts the Library by display name when the cursor holds its ID", async () => {
    const { search } = setup();
    const first = page(await search({}));
    expect((await search({ library: "My Books", cursor: first.nextCursor ?? "" })).ok).toBe(true);
  });

  it.each<[string, Partial<SearchInBookRequest>]>([
    ["another Book", { id: 2 }],
    ["another Format", { format: "txt" }],
    ["another mode", { mode: "keyword" }],
    ["another query", { query: "event 1" }],
    ["another Library", { library: "Work" }],
  ])("refuses a cursor passed with %s as other_search, naming no Library", async (_, other) => {
    const { search } = setup();
    const first = page(await search({}));
    expect(await search({ ...other, cursor: first.nextCursor ?? "" })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "other_search" },
    });
  });

  it.each(["", "not-a-cursor", "eyJ2IjoxfQ"])("refuses a cursor this server did not issue (%j)", async (cursor) => {
    const { search } = setup();
    expect(await search({ cursor })).toEqual({ ok: false, error: { code: "invalid_cursor", reason: "unreadable" } });
  });

  it("refuses a cursor once the Book text changed length", async () => {
    const { texts, search } = setup();
    const first = page(await search({}));
    texts.setText({ libraryId: "My_Books", bookId: 1, format: "epub" }, `${SEVEN} event 7.`);
    expect(await search({ cursor: first.nextCursor ?? "" })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "text_changed" },
    });
  });

  it("refuses a cursor past the matches of a text of the same length", async () => {
    const { texts, search } = setup();
    const first = page(await search({}));
    texts.setText({ libraryId: "My_Books", bookId: 1, format: "epub" }, SEVEN.replaceAll("event", "evenx"));
    expect(await search({ cursor: first.nextCursor ?? "" })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "text_changed" },
    });
  });
});

// "x x x …": n matches of "x"
const many = (n: number): string => "x ".repeat(n);

describe("searchInBook pages, edges", () => {
  it("accepts the cursor's Format named in another case", async () => {
    const { search } = setup();
    const first = page(await search({}));
    expect((await search({ format: "EPUB", cursor: first.nextCursor ?? "" })).ok).toBe(true);
  });

  it("refuses a cursor whose index is just past the matches of a text of the same length", async () => {
    const { texts, search } = setup();
    const first = page(await search({}));
    // three matches left, the cursor names the fourth
    const three = SEVEN.replaceAll(/event(?= [3-6])/g, "evenx");
    texts.setText({ libraryId: "My_Books", bookId: 1, format: "epub" }, three);
    expect(await search({ cursor: first.nextCursor ?? "" })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "text_changed" },
    });
  });

  it("refuses a cursor once the Book no longer has its Format, even with a text of the same length", async () => {
    const { search } = setup();
    const first = page(await search({}));
    const server = new FakeContentServer({ info: { libraries: [myBooks], defaultLibraryId: myBooks.id } });
    const texts = new FakeBookTextSource({ "My_Books/1": { txt: SEVEN } });
    const ports = { libraries: createLibraryResolver({ server }), texts, scanner: createVmRegexScanner() };
    const request = { id: 1, query: "event", mode: "literal" as const, limit: 3, cursor: first.nextCursor ?? "" };
    expect(await searchInBook(ports, request)).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "text_changed" },
    });
  });
});

describe("searchInBook totalCapped", () => {
  it.each<[string, SearchInBookRequest["mode"], string]>([
    ["literal", "literal", "x"],
    ["keyword", "keyword", "x"],
    ["regex", "regex", "x"],
  ])("is false at exactly MAX_MATCHES and true one past it (%s)", async (_, mode, query) => {
    const { texts, search } = setup();
    texts.setText({ libraryId: "My_Books", bookId: 3, format: "txt" }, many(1000));
    texts.setText({ libraryId: "My_Books", bookId: 4, format: "txt" }, many(1001));
    const exact = page(await search({ id: 3, mode, query }));
    const over = page(await search({ id: 4, mode, query }));
    expect([exact.total, exact.totalCapped, over.total, over.totalCapped]).toEqual([1000, false, 1000, true]);
  });

  it("does not page past MAX_MATCHES: the last page of a capped search has no nextCursor", async () => {
    const { texts, search } = setup();
    texts.setText({ libraryId: "My_Books", bookId: 4, format: "txt" }, "x ".repeat(1001));
    const first = page(await search({ id: 4, query: "x", limit: 30 }));
    expect(first.nextCursor).not.toBeNull();
    let cursor = first.nextCursor;
    let last = first;
    for (let pages = 1; cursor !== null && pages < 100; pages++) {
      last = page(await search({ id: 4, query: "x", limit: 30, cursor }));
      cursor = last.nextCursor;
    }
    expect([last.first + last.passages.length - 1, last.nextCursor]).toEqual([1000, null]);
  });
});
