// Use-case seam: name_filter of calibre_list_category_items over FakeContentServer (#451): every item of
// a Category of more than one Content Server page is matched, the Cursor is bound to the filter as
// written, a refused or slow pattern fails as its ErrorCode, and a hierarchy is matched top-level only.
import { describe, expect, it } from "vitest";
import { createVmRegexScanner } from "../../src/adapters/matching/vm-regex-scanner.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { listCategoryItems, type ListCategoryItemsRequest } from "../../src/app/list-category-items.js";
import type { RegexScanner } from "../../src/app/ports/matching.js";
import { err } from "../../src/domain/kernel/result.js";
import { aLibrary } from "../fakes/builders.js";
import { FakeContentServer, type FakeCategory } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

/** The four authors with Martin in their name, in A to Z order after the fillers, with their Book counts. */
const MARTINS: [string, number][] = [
  ["Daniel Jurafsky, James H. Martin", 1],
  ["Martin Fowler", 3],
  ["Robert C. Martin", 5],
  ["robert MARTIN", 2],
];

/** 250 authors A to Z: 246 fillers (`Author 000` …), then the Martins, all past Calibre's default page of 100. */
const AUTHORS: FakeCategory = {
  key: "authors",
  name: "Authors",
  items: [
    ...Array.from({ length: 246 }, (_, i) => ({ name: `Author ${String(i).padStart(3, "0")}`, count: 1 })),
    ...MARTINS.map(([name, count]) => ({ name, count })),
  ],
};

const TAGS: FakeCategory = {
  key: "tags",
  name: "Tags",
  topLevelOnly: true,
  items: [
    { name: "Fiction", count: 6 },
    { name: "Programming", count: 4 },
  ],
};

function shelf(): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    // Calibre answers formats though it does not list it
    categories: { [myBooks.id]: [AUTHORS, TAGS, { key: "formats", name: "Formats", listed: false, items: [] }] },
  });
}

const list = (
  server: FakeContentServer,
  request: Partial<ListCategoryItemsRequest>,
  scanner: RegexScanner = createVmRegexScanner(),
) =>
  listCategoryItems(
    { server, libraries: createLibraryResolver({ server }), scanner },
    { category: "authors", limit: 50, ...request },
  );

const namesOf = (result: Awaited<ReturnType<typeof list>>) =>
  result.ok ? result.value.items.map((item) => item.name) : result.error;

const OTHER_SEARCH = { ok: false, error: { code: "invalid_cursor", reason: "other_search" } } as const;

describe("listCategoryItems with a name_filter", () => {
  it("finds every author named Martin, in any case, past the first Content Server page", async () => {
    const result = await list(shelf(), { nameFilter: "martin" });
    expect(namesOf(result)).toEqual(MARTINS.map(([name]) => name));
  });

  it("counts the matches as the total, with the filter and the Category's item count", async () => {
    const result = await list(shelf(), { nameFilter: "martin" });
    expect(result).toMatchObject({
      ok: true,
      value: { total: 4, offset: 0, nameFilter: { pattern: "martin", categoryTotal: 250 }, nextCursor: null },
    });
  });

  it("reads the whole Category in one request, not one page of 100", async () => {
    const server = shelf();
    await list(server, { nameFilter: "martin" });
    expect(server.categoryCalls.filter((call) => call.limit > 0)).toEqual([
      { libraryId: "My_Books", category: "authors", sort: "name", offset: 0, limit: 250 },
    ]);
  });

  it("keeps the call's sort among the matches", async () => {
    const result = await list(shelf(), { nameFilter: "martin", sort: "count" });
    expect(namesOf(result)).toEqual([
      "Robert C. Martin",
      "Martin Fowler",
      "robert MARTIN",
      "Daniel Jurafsky, James H. Martin",
    ]);
  });

  it("gives each match its query", async () => {
    const result = await list(shelf(), { nameFilter: "fowler" });
    expect(result.ok && result.value.items).toEqual([
      { name: "Martin Fowler", count: 3, query: 'authors:"=Martin Fowler"' },
    ]);
  });

  it("takes a leading (?i) and an alternation", async () => {
    const result = await list(shelf(), { nameFilter: "(?i)^robert|fowler$" });
    expect(namesOf(result)).toEqual(["Martin Fowler", "Robert C. Martin", "robert MARTIN"]);
  });

  it("finds a Cyrillic author by a whole word (#863)", async () => {
    const authors = ["Анна Козак", "Лесь Подерв'янський", "Петро Козаченко"].map((name) => ({ name, count: 1 }));
    const server = new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      categories: { [myBooks.id]: [{ key: "authors", name: "Authors", items: authors }] },
    });
    expect(namesOf(await list(server, { nameFilter: String.raw`\bкозак\b` }))).toEqual(["Анна Козак"]);
  });

  it("gives only the number of matches for limit 0", async () => {
    const result = await list(shelf(), { nameFilter: "martin", limit: 0 });
    expect(result).toMatchObject({ ok: true, value: { total: 4, items: [], nextCursor: null } });
  });

  it("gives no item and the Category's item count when nothing matches", async () => {
    const result = await list(shelf(), { nameFilter: "tolkien" });
    expect(result).toMatchObject({
      ok: true,
      value: { total: 0, items: [], nameFilter: { pattern: "tolkien", categoryTotal: 250 }, nextCursor: null },
    });
  });

  it("lists as without a filter when it is blank", async () => {
    const result = await list(shelf(), { nameFilter: "  ", limit: 2 });
    expect(result).toMatchObject({
      ok: true,
      value: { total: 250, items: [{ name: "Author 000" }, { name: "Author 001" }] },
    });
    expect(result.ok && result.value.nameFilter).toBeUndefined();
  });

  it("tests every name in one scanner call", async () => {
    const vm = createVmRegexScanner();
    const calls: number[] = [];
    const counting: RegexScanner = {
      scan: (...args) => vm.scan(...args),
      matchingIndexes: (regex, texts) => {
        calls.push(texts.length);
        return vm.matchingIndexes(regex, texts);
      },
    };
    await list(shelf(), { nameFilter: "martin" }, counting);
    expect(calls).toEqual([250]);
  });
});

describe("listCategoryItems name_filter failures", () => {
  it.each([
    ["a nested quantifier", "(a+)+"],
    ["a backreference", String.raw`(\w)\1`],
    ["a pattern over 200 characters", "a".repeat(201)],
    ["a pattern that does not compile", "martin("],
  ])("refuses %s as invalid_pattern before any Category request", async (_title, pattern) => {
    const server = shelf();
    const result = await list(server, { nameFilter: pattern });
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_pattern", pattern } });
    expect(server.categoryCalls).toEqual([]);
  });

  it("fails as pattern_timeout when the scanner stops the pattern", async () => {
    const timeout = { code: "pattern_timeout", pattern: "a.*b", seconds: 1 } as const;
    const slow: RegexScanner = { scan: () => err(timeout), matchingIndexes: () => err(timeout) };
    expect(await list(shelf(), { nameFilter: "a.*b" }, slow)).toEqual({
      ok: false,
      error: { ...timeout, libraryId: "My_Books" },
    });
  });

  it("still answers category_not_found for a Category the Library does not have", async () => {
    const result = await list(shelf(), { category: "genres", nameFilter: "martin" });
    expect(result).toMatchObject({ ok: false, error: { code: "category_not_found", requested: "genres" } });
  });
});

describe("listCategoryItems name_filter on a hierarchy", () => {
  it("matches only the top-level items Calibre lists, and says so", async () => {
    const result = await list(shelf(), { category: "tags", nameFilter: "classic|programming" });
    expect(result).toMatchObject({
      ok: true,
      value: {
        total: 1,
        items: [{ name: "Programming" }],
        topLevelOnly: true,
        nameFilter: { pattern: "classic|programming", categoryTotal: 2 },
      },
    });
  });
});

/** The cursor of the first page of `request`. */
async function cursorOf(server: FakeContentServer, request: Partial<ListCategoryItemsRequest>): Promise<string> {
  const first = await list(server, request);
  if (!first.ok || first.value.nextCursor === null) throw new Error("the first page has no cursor");
  return first.value.nextCursor;
}

describe("listCategoryItems name_filter paging", () => {
  it("walks every match once at limit 2", async () => {
    const server = shelf();
    const first = await list(server, { nameFilter: "martin", limit: 2 });
    const cursor = first.ok ? (first.value.nextCursor ?? "") : "";
    const second = await list(server, { cursor, limit: 2 });
    expect([namesOf(first), namesOf(second)]).toEqual([
      ["Daniel Jurafsky, James H. Martin", "Martin Fowler"],
      ["Robert C. Martin", "robert MARTIN"],
    ]);
    expect(second).toMatchObject({ ok: true, value: { offset: 2, total: 4, nextCursor: null } });
  });

  it.each([
    ["omits it", undefined],
    ["repeats it blank", " "],
    ["repeats it as written", "martin"],
  ])("continues the cursor's filter when the call %s", async (_title, nameFilter) => {
    const server = shelf();
    const cursor = await cursorOf(server, { nameFilter: "martin", limit: 2 });
    expect(namesOf(await list(server, { cursor, nameFilter, limit: 2 }))).toEqual([
      "Robert C. Martin",
      "robert MARTIN",
    ]);
  });

  it.each([
    ["another pattern", "fowler"],
    ["the same pattern in another case", "Martin"],
  ])("refuses a filtered cursor given %s", async (_title, nameFilter) => {
    const server = shelf();
    const cursor = await cursorOf(server, { nameFilter: "martin", limit: 2 });
    expect(await list(server, { cursor, nameFilter, limit: 2 })).toEqual(OTHER_SEARCH);
  });

  it("refuses a cursor of an unfiltered list given a filter", async () => {
    const server = shelf();
    const cursor = await cursorOf(server, { limit: 2 });
    expect(await list(server, { cursor, nameFilter: "martin", limit: 2 })).toEqual(OTHER_SEARCH);
  });
});

// The two reads behind a filter (#451 mutation survivors): a count, then every item; each can fail.
describe("listCategoryItems name_filter reads", () => {
  it("asks for the count alone, then for every item in the call's sort", async () => {
    const server = shelf();
    await list(server, { nameFilter: "martin", sort: "count" });
    expect(server.categoryCalls).toEqual([
      { libraryId: "My_Books", category: "authors", sort: "count", offset: 0, limit: 0 },
      { libraryId: "My_Books", category: "authors", sort: "count", offset: 0, limit: 250 },
    ]);
  });

  it("asks nothing more of a Category with no items", async () => {
    const server = new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      categories: { [myBooks.id]: [{ key: "series", name: "Series", items: [] }] },
    });
    const result = await list(server, { category: "series", nameFilter: "holmes" });
    expect(result).toMatchObject({ ok: true, value: { total: 0, nameFilter: { categoryTotal: 0 } } });
    expect(server.categoryCalls.map((call) => call.limit)).toEqual([0]);
  });

  const timeout = { code: "timeout", retryable: true, url: "http://localhost:8080", attempts: 3 } as const;

  it("fails with the Library when the count cannot be read", async () => {
    const server = shelf();
    server.failCategoryItemsWith("authors", timeout);
    expect(await list(server, { nameFilter: "martin" })).toEqual({
      ok: false,
      error: { ...timeout, libraryId: "My_Books" },
    });
  });

  it("fails with the Library when the items cannot be read after the count", async () => {
    /** Answers the count, then times out on the read of every item. */
    class FailsFullRead extends FakeContentServer {
      override categoryItems(...args: Parameters<FakeContentServer["categoryItems"]>) {
        const [, , page] = args;
        return page.limit > 0 ? Promise.resolve(err(timeout)) : super.categoryItems(...args);
      }
    }
    const server = new FailsFullRead({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      categories: { [myBooks.id]: [AUTHORS] },
    });
    expect(await list(server, { nameFilter: "martin" })).toEqual({
      ok: false,
      error: { ...timeout, libraryId: "My_Books" },
    });
  });

  it("names the filter as written when it times out, not its compiled source", async () => {
    const slow: RegexScanner = {
      scan: () => err({ code: "pattern_timeout", pattern: "x", seconds: 1 }),
      matchingIndexes: (regex) => err({ code: "pattern_timeout", pattern: regex.source, seconds: 1 }),
    };
    const result = await list(shelf(), { nameFilter: "(?i)a.*b" }, slow);
    expect(result).toMatchObject({ ok: false, error: { code: "pattern_timeout", pattern: "(?i)a.*b" } });
  });
});
