// Use-case seam: calibre_list_category_items over FakeContentServer (#182): Library choice, Category
// choice by lookup name or display name, paging, sort, limit 0, the Cursor bound to its Library,
// Category and sort, and category_not_found with every Category's item count.
import { describe, expect, it } from "vitest";
import { createVmRegexScanner } from "../../src/adapters/matching/vm-regex-scanner.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { listCategoryItems, type ListCategoryItemsRequest } from "../../src/app/list-category-items.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer, type FakeCategory } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
const work = aLibrary({ id: "Work", name: "Work" });

/** A Category of My_Books, its items A to Z as `[name, count, average rating]`. */
const category = (key: string, name: string, rows: [string, number, number][]): FakeCategory => ({
  key,
  name,
  items: rows.map(([item, count, rating]) => ({ name: item, count, rating })),
});

const TAGS = category("tags", "Tags", [
  ["Classic", 7, 4.8],
  ["Detective", 2, 5],
  ["Fiction", 6, 4.8],
  ["Open license", 4, 5],
  ["Textbook", 3, 5],
]);
const AUTHORS = category("authors", "Authors", [
  ["Jane Austen", 1, 5],
  ["Arthur Conan Doyle", 2, 5],
]);
const RATING = category("rating", "Rating", [
  ["★★★★", 1, 4],
  ["★★★★★", 6, 5],
]);
const SHELF = category("#shelf", "Shelf", [
  ["Detective shelf", 2, 5],
  ["Quarantine", 1, 4],
]);
const READING = category("@Reading", "Reading", [["Fiction", 6, 4.8]]);
const FORMATS: FakeCategory = {
  ...category("formats", "Formats", [
    ["EPUB", 8, 0],
    ["PDF", 5, 0],
  ]),
  listed: false,
};

/** My_Books holds the Categories above, Work only its tags. */
function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks, work], defaultLibraryId: myBooks.id },
    categories: {
      [myBooks.id]: [AUTHORS, RATING, READING, SHELF, TAGS, FORMATS],
      [work.id]: [category("tags", "Tags", [["Reports", 3, 0]])],
    },
  });
}

const over = (server: FakeContentServer) => ({
  server,
  libraries: createLibraryResolver({ server }),
  scanner: createVmRegexScanner(),
});

const list = (server: FakeContentServer, request: Partial<ListCategoryItemsRequest>) =>
  listCategoryItems(over(server), { category: "tags", limit: 50, ...request });

const namesOf = (result: Awaited<ReturnType<typeof list>>) =>
  result.ok ? result.value.items.map((item) => item.name) : result.error;

const timeout: ContentServerError = { code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 };

describe("listCategoryItems", () => {
  it("gives the three most used tags with their counts and queries, and a cursor to the next page", async () => {
    const result = await list(shelf(), { sort: "count", limit: 3 });
    expect(result).toEqual({
      ok: true,
      value: {
        libraryId: "My_Books",
        category: { key: "tags", name: "Tags" },
        sort: "count",
        total: 5,
        offset: 0,
        items: [
          { name: "Classic", count: 7, query: 'tags:"=Classic"' },
          { name: "Fiction", count: 6, query: 'tags:"=Fiction"' },
          { name: "Open license", count: 4, query: 'tags:"=Open license"' },
        ],
        topLevelOnly: false,
        nextCursor: expect.any(String),
      },
    });
  });

  it("lists A to Z by default, all of it on one page without a cursor", async () => {
    const result = await list(shelf(), {});
    expect(result).toMatchObject({ ok: true, value: { sort: "name", total: 5, nextCursor: null } });
    expect(namesOf(result)).toEqual(["Classic", "Detective", "Fiction", "Open license", "Textbook"]);
  });

  it("asks Calibre for the page, the Category by its lookup name", async () => {
    const server = shelf();
    await list(server, { category: "Shelf", sort: "rating", limit: 1 });
    expect(server.categoryCalls).toEqual([
      { libraryId: "My_Books", category: "#shelf", sort: "rating", offset: 0, limit: 1 },
    ]);
  });

  it.each(["Shelf", "#SHELF", "shelf", "#shelf"])("reaches the custom column #shelf for %j", async (requested) => {
    const result = await list(shelf(), { category: requested });
    expect(result).toMatchObject({ ok: true, value: { category: { key: "#shelf", name: "Shelf" } } });
  });

  it("gives each custom column item its exact query", async () => {
    const result = await list(shelf(), { category: "Shelf" });
    expect(result.ok && result.value.items.map((item) => item.query)).toEqual([
      '#shelf:"=Detective shelf"',
      '#shelf:"=Quarantine"',
    ]);
  });

  it("reaches formats, which Calibre does not list", async () => {
    expect(namesOf(await list(shelf(), { category: "formats" }))).toEqual(["EPUB", "PDF"]);
  });

  it("gives a rating item the query by its number of stars", async () => {
    const result = await list(shelf(), { category: "rating" });
    expect(result.ok && result.value.items.map((item) => item.query)).toEqual(['rating:"=4"', 'rating:"=5"']);
  });

  it("gives an item of a user Category no query", async () => {
    const result = await list(shelf(), { category: "Reading" });
    expect(result.ok && result.value.items).toEqual([{ name: "Fiction", count: 6, query: null }]);
  });

  it("says when Calibre listed only the top-level items of a hierarchy", async () => {
    const server = new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      categories: { [myBooks.id]: [{ ...TAGS, topLevelOnly: true }] },
    });
    expect(await list(server, {})).toMatchObject({ ok: true, value: { topLevelOnly: true } });
  });

  it("gives only the number of items for limit 0, with one count-only request", async () => {
    const server = shelf();
    const result = await list(server, { sort: "count", limit: 0 });
    expect(result).toMatchObject({ ok: true, value: { total: 5, offset: 0, items: [], nextCursor: null } });
    expect(server.categoryCalls).toEqual([
      { libraryId: "My_Books", category: "tags", sort: "count", offset: 0, limit: 0 },
    ]);
  });

  it("chooses the Library by display name", async () => {
    const result = await list(shelf(), { library: "Work" });
    expect(result).toMatchObject({ ok: true, value: { libraryId: "Work", total: 1 } });
  });

  it("refuses a Library the Content Server does not serve, before any Category request", async () => {
    const server = shelf();
    const result = await list(server, { library: "Nope" });
    expect(result).toMatchObject({ ok: false, error: { code: "library_not_found", libraryId: "Nope" } });
    expect(server.categoryCalls).toEqual([]);
  });

  it("refuses an unknown Category with every Category and its item count, one count-only request each", async () => {
    const server = shelf();
    const result = await list(server, { category: "genres" });
    expect(result).toEqual({
      ok: false,
      error: {
        code: "category_not_found",
        requested: "genres",
        libraryId: "My_Books",
        categories: [
          { key: "authors", name: "Authors", items: 2 },
          { key: "rating", name: "Rating", items: 2 },
          { key: "@Reading", name: "Reading", items: 1 },
          { key: "#shelf", name: "Shelf", items: 2 },
          { key: "tags", name: "Tags", items: 5 },
          { key: "formats", name: "Formats", items: 2 },
        ],
      },
    });
    expect(server.categoryCalls.map((call) => [call.category, call.limit])).toEqual([
      ["authors", 0],
      ["rating", 0],
      ["@Reading", 0],
      ["#shelf", 0],
      ["tags", 0],
      ["formats", 0],
    ]);
  });

  it("fails the unknown Category with the count that failed, in its Library", async () => {
    const server = shelf();
    server.failCategoryItemsWith("#shelf", timeout);
    expect(await list(server, { category: "genres" })).toEqual({
      ok: false,
      error: { ...timeout, libraryId: "My_Books" },
    });
  });

  it("fails with the Library when its Categories cannot be read", async () => {
    const server = shelf();
    server.failCategoriesWith(timeout);
    expect(await list(server, {})).toEqual({ ok: false, error: { ...timeout, libraryId: "My_Books" } });
  });

  it("fails with the Library when the page cannot be read", async () => {
    const server = shelf();
    server.failCategoryItemsWith("tags", timeout);
    expect(await list(server, {})).toEqual({ ok: false, error: { ...timeout, libraryId: "My_Books" } });
  });
});

/** The cursor of the first page of `request`. */
async function cursorOf(server: FakeContentServer, request: Partial<ListCategoryItemsRequest>): Promise<string> {
  const first = await list(server, request);
  if (!first.ok || first.value.nextCursor === null) throw new Error("the first page has no cursor");
  return first.value.nextCursor;
}

describe("listCategoryItems paging", () => {
  it("continues the same list from its cursor, in its sort, to the last page", async () => {
    const server = shelf();
    const cursor = await cursorOf(server, { sort: "count", limit: 3 });
    const next = await list(server, { cursor, limit: 3 });
    expect(next).toMatchObject({ ok: true, value: { sort: "count", offset: 3, nextCursor: null } });
    expect(namesOf(next)).toEqual(["Textbook", "Detective"]);
  });

  it("takes the cursor with the same Category, by another of its names, the same sort and Library", async () => {
    const server = shelf();
    const cursor = await cursorOf(server, { category: "#shelf", sort: "name", limit: 1 });
    const next = await list(server, { cursor, category: "Shelf", sort: "name", library: "My Books", limit: 1 });
    expect(namesOf(next)).toEqual(["Quarantine"]);
  });

  it("continues the cursor's Category when the call repeats it blank, as not given (#390)", async () => {
    const server = shelf();
    const cursor = await cursorOf(server, { category: "#shelf", sort: "name", limit: 1 });
    const next = await list(server, { cursor, category: " ", limit: 1 });
    expect(namesOf(next)).toEqual(["Quarantine"]);
  });

  it.each<[string, Partial<ListCategoryItemsRequest>]>([
    ["another Category", { category: "authors" }],
    ["another sort", { sort: "name" }],
    ["another Library", { library: "Work" }],
  ])("refuses a tags cursor reused for %s", async (_title, change) => {
    const server = shelf();
    const cursor = await cursorOf(server, { sort: "count", limit: 3 });
    const result = await list(server, { cursor, limit: 3, ...change });
    expect(result).toEqual({ ok: false, error: { code: "invalid_cursor", reason: "other_search" } });
  });

  it("refuses a cursor this server did not issue, before any request", async () => {
    const server = shelf();
    const result = await list(server, { cursor: "not-a-cursor" });
    expect(result).toEqual({ ok: false, error: { code: "invalid_cursor", reason: "unreadable" } });
    expect(server.categoryCalls).toEqual([]);
  });

  it("gives no items and no cursor past the end", async () => {
    const server = shelf();
    const cursor = await cursorOf(server, { sort: "count", limit: 3 });
    // the same Library after all but one tag were removed
    const past = await list(
      new FakeContentServer({
        info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
        categories: { [myBooks.id]: [category("tags", "Tags", [["Classic", 7, 4.8]])] },
      }),
      { cursor, limit: 3 },
    );
    expect(past).toMatchObject({ ok: true, value: { total: 1, offset: 3, items: [], nextCursor: null } });
  });
});
