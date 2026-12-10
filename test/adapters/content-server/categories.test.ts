// Category browsing through the ContentServer adapter (#182): what is sent for each page, and how every
// answer shape is read. The recorded answers are in the contract suite; the replies here are hand-made
// from `srv/ajax.py` (Calibre v9.20.0) for shapes no recording has: a user Category, a hierarchy, a 404.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import type { ContentServer } from "../../../src/app/ports/content-server.js";
import type { CategoryPageRequest } from "../../../src/domain/library/category.js";
import type { JsonValue } from "../../../src/domain/kernel/json.js";
import { startReplayServer, type Canned, type ReplayServer } from "../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

/** The adapter over a Content Server that answers every request with `canned`. */
async function serverAnswering(canned: Canned): Promise<{ server: ContentServer; replay: ReplayServer }> {
  const replay = await startReplayServer({ intercept: () => canned });
  started.push(replay);
  const server = createContentServer({
    serverUrl: replay.url,
    requestTimeoutMs: 1000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
  });
  return { server, replay };
}

const json = (body: JsonValue): Canned => ({ body: JSON.stringify(body) });

/** `/ajax/category`'s answer with these items and sub-categories. */
const categoryAnswer = (items: JsonValue[], subcategories: JsonValue[] = [], total = items.length): Canned =>
  json({ category_name: "Tags", total_num: total, offset: 0, num: items.length, subcategories, items });

const anItem = (name: string, count: number): JsonValue => ({
  name,
  average_rating: 0,
  count,
  url: "/ajax/books_in/74616773/1/My%20Books",
  has_children: false,
});

async function sentFor(category: string, page: CategoryPageRequest): Promise<string[]> {
  const { server, replay } = await serverAnswering(categoryAnswer([]));
  await server.categoryItems("My Books", category, page);
  return replay.requests.map((r) => r.target);
}

describe("a page of a Category", () => {
  it.each<[CategoryPageRequest, string]>([
    [{ sort: "name", offset: 0, limit: 50 }, "?num=50&sort=name&sort_order=asc"],
    [{ sort: "count", offset: 0, limit: 3 }, "?num=3&sort=popularity&sort_order=desc"],
    [{ sort: "rating", offset: 10, limit: 5 }, "?num=5&offset=10&sort=rating&sort_order=desc"],
    [{ sort: "count", offset: 20, limit: 0 }, "?num=0"],
  ])("asks for %o as %s, the Category's lookup name in hex", async (page, query) => {
    expect(await sentFor("tags", page)).toEqual([`/ajax/category/74616773/My%20Books${query}`]);
  });

  it("encodes a custom column's lookup name, # included, as UTF-8 hex", async () => {
    expect(await sentFor("#полка", { sort: "name", offset: 0, limit: 1 })).toEqual([
      "/ajax/category/23d0bfd0bed0bbd0bad0b0/My%20Books?num=1&sort=name&sort_order=asc",
    ]);
  });

  it("encodes a byte below 0x10 with its leading zero", async () => {
    expect(await sentFor("#a\tb", { sort: "name", offset: 0, limit: 1 })).toEqual([
      "/ajax/category/23610962/My%20Books?num=1&sort=name&sort_order=asc",
    ]);
  });

  it("reads an empty Category and an item no Book carries any more", async () => {
    const empty = await serverAnswering(categoryAnswer([]));
    const none = await empty.server.categoryItems("My Books", "series", { sort: "name", offset: 0, limit: 50 });
    expect(none).toEqual({ ok: true, value: { total: 0, items: [], topLevelOnly: false } });
    const unused = await serverAnswering(categoryAnswer([anItem("Draft", 0)]));
    const zero = await unused.server.categoryItems("My Books", "tags", { sort: "name", offset: 0, limit: 50 });
    expect(zero).toEqual({ ok: true, value: { total: 1, items: [{ name: "Draft", count: 0 }], topLevelOnly: false } });
  });

  it("says Calibre listed only the top-level items when the answer has sub-categories", async () => {
    const sub = { name: "Python", url: "/ajax/category/x/My%20Books", icon: "/icon/tags.png", is_category: true };
    const { server } = await serverAnswering(categoryAnswer([anItem("Programming", 3)], [sub]));
    const result = await server.categoryItems("My Books", "tags", { sort: "name", offset: 0, limit: 50 });
    expect(result).toEqual({
      ok: true,
      value: { total: 1, items: [{ name: "Programming", count: 3 }], topLevelOnly: true },
    });
  });

  it.each<[string, Canned]>([
    ["not JSON", { body: "<html>" }],
    ["null", json(null)],
    ["no total", json({ items: [] })],
    ["items that are not a list", json({ total_num: 1, items: {}, subcategories: [] })],
    ["an item without a count", json({ total_num: 1, items: [{ name: "X" }], subcategories: [] })],
    ["an item whose name is a number", json({ total_num: 1, items: [{ name: 7, count: 1 }], subcategories: [] })],
    ["a negative total", json({ total_num: -1, items: [], subcategories: [] })],
  ])("is a bad_response for an answer with %s", async (_title, canned) => {
    const { server } = await serverAnswering(canned);
    const result = await server.categoryItems("My Books", "tags", { sort: "name", offset: 0, limit: 50 });
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", retryable: false, status: 200 } });
  });

  it("is a 404 bad_response for a Category Calibre does not have", async () => {
    const { server } = await serverAnswering({ status: 404, body: "Category 'genres' not found" });
    const result = await server.categoryItems("My Books", "genres", { sort: "name", offset: 0, limit: 50 });
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 404 } });
  });
});

/** One entry of `/ajax/categories`: its url names the Category by its lookup name in hex. */
const entry = (name: string, key: string, isCategory = true): JsonValue => ({
  name,
  url: `/ajax/category/${Buffer.from(key, "utf8").toString("hex")}/My%20Books`,
  icon: "/icon/tags.png",
  is_category: isCategory,
});

describe("the Categories of a Library", () => {
  it("names each by the lookup name its url holds in hex, a user Category by its @ name", async () => {
    const { server, replay } = await serverAnswering(
      json([
        entry("Newest", "newest", false),
        entry("Tags", "tags"),
        entry("Reading", "@Reading"),
        entry("Полка", "#полка"),
      ]),
    );
    expect(await server.categories("My Books")).toEqual({
      ok: true,
      value: [
        { key: "tags", name: "Tags" },
        { key: "@Reading", name: "Reading" },
        { key: "#полка", name: "Полка" },
      ],
    });
    expect(replay.requests.map((r) => r.target)).toEqual(["/ajax/categories/My%20Books"]);
  });

  it.each<[string, Canned]>([
    ["not a list", json({})],
    ["an entry without a url", json([{ name: "Tags", is_category: true }])],
    [
      "a url that does not end in the hex name and Library",
      json([{ name: "Tags", url: "/ajax/x", is_category: true }]),
    ],
    ["a url whose name is not hex", json([{ name: "Tags", url: "/ajax/category/zz/My%20Books", is_category: true }])],
    ["an entry without a name", json([{ url: "/ajax/category/74616773/My%20Books", is_category: true }])],
    ["a null entry", json([null])],
    ["a name with a non-hex prefix", json([{ name: "Tags", url: "/ajax/category/zz74616773/L", is_category: true }])],
    ["a name with a non-hex suffix", json([{ name: "Tags", url: "/ajax/category/74616773zz/L", is_category: true }])],
    ["a name of odd length", json([{ name: "Tags", url: "/ajax/category/7461677/L", is_category: true }])],
    ["a name that is not UTF-8", json([{ name: "Tags", url: "/ajax/category/ff/L", is_category: true }])],
  ])("is a bad_response for an answer that is %s", async (_title, canned) => {
    const { server } = await serverAnswering(canned);
    expect(await server.categories("My Books")).toMatchObject({ ok: false, error: { code: "bad_response" } });
  });

  it("is a 404 bad_response for a Library Calibre does not serve", async () => {
    const { server } = await serverAnswering({ status: 404, body: "No library with id: 'Nope'" });
    expect(await server.categories("Nope")).toMatchObject({ ok: false, error: { code: "bad_response", status: 404 } });
  });
});

describe("the Categories of a Library, a url that is no string", () => {
  it("is a bad_response for a url that is a list holding a Category's url", async () => {
    const { server } = await serverAnswering(
      json([{ name: "Tags", url: ["/ajax/category/74616773/My%20Books"], is_category: true }]),
    );
    expect(await server.categories("My Books")).toMatchObject({
      ok: false,
      error: { code: "bad_response", status: 200 },
    });
  });
});

// #581: a count must be a whole number, as Calibre's are; hand-made answers (ADR-0015 exception)
describe("the items of a Category, a count that is no whole number", () => {
  it.each<[string, Canned]>([
    ["a fractional total", json({ total_num: 1.5, items: [], subcategories: [] })],
    ["an item with a fractional count", json({ total_num: 1, items: [{ name: "X", count: 1.5 }], subcategories: [] })],
  ])("is a bad_response for an answer with %s", async (_title, canned) => {
    const { server } = await serverAnswering(canned);
    const result = await server.categoryItems("My Books", "tags", { sort: "name", offset: 0, limit: 50 });
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
  });
});
