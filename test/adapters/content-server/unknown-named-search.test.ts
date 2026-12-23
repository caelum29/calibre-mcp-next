// The Content Server adapter's reads after Calibre's bare 500 to an expression (#498, ADR-0015): the
// Library's names are read once, only for an expression with a `search:` or `vl:` term.
import { describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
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
