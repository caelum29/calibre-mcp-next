// The names of a Library's Saved searches and Virtual libraries through the Content Server adapter,
// against the replay server (#498, ADR-0015): which requests they cost and when a kind is unknown.
import { describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { replay, settings } from "./replay-adapter.js";

const INIT = "/interface-data/init?library_id=test-library&num=0";
const CATEGORIES = "/ajax/categories/test-library";
/** The Saved searches Category: its lookup name `search` in hex, as #497 recorded it. */
const SAVED = "/ajax/category/736561726368/test-library";
const FIRST_PAGE = `${SAVED}?num=50&sort=name&sort_order=asc`;

/** A page of the Saved searches Category as Calibre answers it (hand-made: the Test library has one). */
const pageOf = (total: number, names: string[], subcategories: object[] = []) => ({
  body: JSON.stringify({ total_num: total, items: names.map((name) => ({ name, count: 0 })), subcategories }),
});

const names = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `Search ${from + i}`);

describe("namedSearches", () => {
  it("shares the /interface-data/init request of the Custom columns asked beside it", async () => {
    const server = await replay();
    const adapter = createContentServer(settings(server.url));
    const [columns, named] = await Promise.all([
      adapter.customColumns("test-library"),
      adapter.namedSearches("test-library"),
    ]);
    expect(columns.ok).toBe(true);
    expect(named).toEqual({ savedSearches: ["Detective stories"], virtualLibraries: ["Leisure reading"] });
    expect(server.requests.map((r) => r.target).toSorted()).toEqual([CATEGORIES, FIRST_PAGE, INIT].toSorted());
  });

  it("reads the names again on the next call: a Virtual library may be new", async () => {
    const server = await replay();
    const adapter = createContentServer(settings(server.url));
    await adapter.namedSearches("test-library");
    await adapter.namedSearches("test-library");
    expect(server.requests.filter((r) => r.target === INIT)).toHaveLength(2);
  });

  it("says a Library without the Saved searches Category has none, asking for no page of it", async () => {
    const server = await replay({
      intercept: (target) => (target === CATEGORIES ? { body: "[]" } : undefined),
    });
    const named = await createContentServer(settings(server.url)).namedSearches("test-library");
    expect(named.savedSearches).toEqual([]);
    expect(server.requests.filter((r) => r.target.startsWith(SAVED))).toEqual([]);
  });

  it("asks for no page when Calibre lists other Categories only", async () => {
    const authors = [{ name: "Authors", url: "/ajax/category/617574686f7273/test-library", is_category: true }];
    const server = await replay({
      intercept: (target) => (target === CATEGORIES ? { body: JSON.stringify(authors) } : undefined),
    });
    const named = await createContentServer(settings(server.url)).namedSearches("test-library");
    expect(named.savedSearches).toEqual([]);
    expect(server.requests.filter((r) => r.target.startsWith(SAVED))).toEqual([]);
  });

  it("reads every page of a Library with more than 50 Saved searches", async () => {
    const server = await replay({
      intercept: (target) => {
        if (!target.startsWith(SAVED)) return undefined;
        return target.includes("offset=50") ? pageOf(52, names(51, 52)) : pageOf(52, names(1, 50));
      },
    });
    const named = await createContentServer(settings(server.url)).namedSearches("test-library");
    expect(named.savedSearches).toEqual(names(1, 52));
  });

  it.each([
    ["the Categories cannot be read", CATEGORIES, { status: 500 }],
    ["the Categories are no list", CATEGORIES, { body: "{}" }],
    ["the Category page cannot be read", FIRST_PAGE, { status: 500 }],
    ["the Category page has no items list", FIRST_PAGE, { body: "{}" }],
    ["Calibre stops short of its own total", SAVED, pageOf(3, [])],
    ["Calibre shows them as a hierarchy, listing only the top level", FIRST_PAGE, pageOf(1, ["Rust"], [{ name: "A" }])],
  ])("leaves only the Saved searches unknown when %s", async (_, broken, canned) => {
    const server = await replay({ intercept: (target) => (target.startsWith(broken) ? canned : undefined) });
    expect(await createContentServer(settings(server.url)).namedSearches("test-library")).toEqual({
      savedSearches: "unknown",
      virtualLibraries: ["Leisure reading"],
    });
  });

  it.each([
    ["the init document cannot be read", { status: 500 }],
    ["the init document names no virtual_libraries", { body: "{}" }],
    ["the init document is null", { body: "null" }],
    ["virtual_libraries is null", { body: '{"virtual_libraries": null}' }],
    ["virtual_libraries is a text", { body: '{"virtual_libraries": "Craft"}' }],
    ["virtual_libraries is a list", { body: '{"virtual_libraries": ["Craft"]}' }],
  ])("leaves only the Virtual libraries unknown when %s", async (_, canned) => {
    const server = await replay({ intercept: (target) => (target === INIT ? canned : undefined) });
    expect(await createContentServer(settings(server.url)).namedSearches("test-library")).toEqual({
      savedSearches: ["Detective stories"],
      virtualLibraries: "unknown",
    });
  });
});
