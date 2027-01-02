// The Content Server adapter's reads after Calibre refuses an expression (#498, ADR-0015), with a bare 500 or,
// from 9.22 on, a 400 (#1020): the names are read once, only for an expression with a `search:` or `vl:` term.
import { describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import type { ReplayOptions } from "../../fakes/replay-server.js";
import { replay, settings } from "./replay-adapter.js";

const PAGE = { offset: 0, limit: 20 };
const PROBE = "/ajax/search/test-library?num=0";
const UNKNOWN = 'search:"=NoSuchName"';
const SEARCH = "/ajax/search/test-library?query=search%3A%22%3DNoSuchName%22&num=20";
const NAME_READS = [
  "/ajax/categories/test-library",
  "/ajax/category/736561726368/test-library?num=50&sort=name&sort_order=asc",
  "/interface-data/init?library_id=test-library&num=0",
];
const unknownName = { kind: "savedSearches", term: UNKNOWN, names: ["Detective stories"] };

describe("a search Calibre refuses with a bare 500 (#498)", () => {
  it("reads the Library's names once, after the probe, and names the unknown one", async () => {
    const server = await replay();
    const result = await createContentServer(settings(server.url)).search("test-library", UNKNOWN, PAGE);
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_query", unknownName } });
    const targets = server.requests.map((r) => r.target);
    expect(targets.slice(0, 2)).toEqual([SEARCH, PROBE]);
    expect(targets.slice(2).toSorted()).toEqual(NAME_READS.toSorted());
  });

  it("sends nothing but the search for a known name", async () => {
    const server = await replay();
    await createContentServer(settings(server.url)).search("test-library", 'vl:"Leisure reading"', PAGE);
    expect(server.requests.map((r) => r.target)).toEqual([
      "/ajax/search/test-library?query=vl%3A%22Leisure%20reading%22&num=20",
    ]);
  });

  it("keeps the plain refusal when the names cannot be read", async () => {
    const server = await replay({
      intercept: (target) => (target.startsWith("/ajax/categories") ? { status: 500 } : undefined),
    });
    const result = await createContentServer(settings(server.url)).search("test-library", UNKNOWN, PAGE);
    expect(result).toEqual({
      ok: false,
      error: {
        code: "invalid_query",
        retryable: false,
        url: server.url,
        query: UNKNOWN,
        reason: expect.stringContaining("an unclosed parenthesis is the usual cause"),
      },
    });
  });

  it("keeps the plain refusal when every name is there: Calibre refused something else", async () => {
    const server = await replay({
      intercept: (target) => (target.includes("query=") ? { status: 500 } : undefined),
    });
    const query = 'vl:"Leisure reading" and (tags:x';
    const result = await createContentServer(settings(server.url)).search("test-library", query, PAGE);
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_query", query } });
    expect(!result.ok && result.error).not.toHaveProperty("unknownName");
  });
});

describe("a full-text search within an unknown name (#498)", () => {
  it("carries the unknown name into the refusal of within", async () => {
    // Calibre's 500 to the restriction and to the count search, neither recorded for this expression
    const server = await replay({
      intercept: (target) => (target.includes("NoSuchName") ? { status: 500 } : undefined),
    });
    const result = await createContentServer(settings(server.url)).ftsSearch("test-library", "darcy", UNKNOWN);
    expect(result).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "unparsable_within", within: UNKNOWN, unknownName },
    });
  });
});

/** A replay of Calibre 9.22, which says why it refuses an expression (#1020). */
const replay922 = (options?: ReplayOptions) => replay({ writeServer: "calibre-9-22", ...options });

describe("a search Calibre refuses with a 400 and its reason (#1020)", () => {
  it("reads the Library's names without a probe, and names the unknown one", async () => {
    const server = await replay922();
    const result = await createContentServer(settings(server.url)).search("test-library", UNKNOWN, PAGE);
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_query", unknownName } });
    const targets = server.requests.map((r) => r.target);
    expect(targets[0]).toBe(SEARCH);
    expect(targets.slice(1).toSorted()).toEqual(NAME_READS.toSorted());
  });

  it.each([
    ["(tags:detective", 20, "Invalid search expression: missing )"],
    ["id:18..21", 100, "Invalid search expression: Non-numeric value in query: 18..21"],
  ])("keeps Calibre's reason for %s, which names none, and sends nothing more", async (query, limit, reason) => {
    const server = await replay922();
    const result = await createContentServer(settings(server.url)).search("test-library", query, { offset: 0, limit });
    expect(result).toEqual({
      ok: false,
      error: { code: "invalid_query", retryable: false, url: server.url, query, reason },
    });
    expect(server.requests).toHaveLength(1);
  });

  it("keeps Calibre's reason for a known Saved search that names a missing one", async () => {
    const query = 'search:"=Probe nested"';
    // the recorded page of Saved searches, from before this one was added
    const names = {
      category_name: "Saved searches",
      base_url: "/ajax/category/736561726368/test-library",
      total_num: 1,
      offset: 0,
      num: 1,
      sort: "name",
      sort_order: "asc",
      subcategories: [],
      items: [{ name: "Probe nested", average_rating: 0, count: 0, url: "/ajax/books_in/x/y/z", has_children: false }],
    };
    const server = await replay922({
      intercept: (target) => (target.startsWith("/ajax/category/") ? { body: JSON.stringify(names) } : undefined),
    });
    const result = await createContentServer(settings(server.url)).search("test-library", query, PAGE);
    const reason = "Invalid search expression: Unknown saved search: Detective stories";
    expect(result).toEqual({
      ok: false,
      error: { code: "invalid_query", retryable: false, url: server.url, query, reason },
    });
    expect(server.requests.map((r) => r.target)).toContain(NAME_READS[1]);
  });

  it("keeps Calibre's reason when the names cannot be read", async () => {
    const server = await replay922({
      intercept: (target) => (target.startsWith("/ajax/categories") ? { status: 500 } : undefined),
    });
    const result = await createContentServer(settings(server.url)).search("test-library", UNKNOWN, PAGE);
    const reason = "Invalid search expression: Unknown saved search: NoSuchName";
    expect(result).toEqual({
      ok: false,
      error: { code: "invalid_query", retryable: false, url: server.url, query: UNKNOWN, reason },
    });
  });

  it("names the unknown name of an expression with a syntax error too", async () => {
    const query = `(${UNKNOWN}`;
    const server = await replay922({
      intercept: (target) =>
        target.includes("query=") ? { status: 400, body: "Invalid search expression: missing )" } : undefined,
    });
    const result = await createContentServer(settings(server.url)).search("test-library", query, PAGE);
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_query", query, unknownName } });
  });

  it("counts a refused within once, without a probe", async () => {
    const server = await replay922();
    await createContentServer(settings(server.url)).ftsSearch("test-library", "darcy", "(tags:detective");
    expect(server.requests.map((r) => r.target)).toEqual([
      "/fts/search?library_id=test-library&query=darcy&restriction=(tags%3Adetective",
      "/ajax/search/test-library?query=(tags%3Adetective&num=0",
    ]);
  });

  it("gives no reason for a refused within when Calibre's 400 has none", async () => {
    const within = "(tags:detective";
    const server = await replay922({
      intercept: (target) => (target.startsWith("/ajax/search") ? { status: 400, body: "" } : undefined),
    });
    const result = await createContentServer(settings(server.url)).ftsSearch("test-library", "darcy", within);
    expect(result).toEqual({ ok: false, error: { code: "invalid_input", reason: "unparsable_within", within } });
  });
});
