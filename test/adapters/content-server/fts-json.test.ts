// Calibre's full-text search JSON (#19): what the parser tolerates from /fts/search and
// /fts/snippets, and which shapes it refuses (the adapter turns those into bad_response).
import { describe, expect, it } from "vitest";
import { parseFtsMatches, parseFtsSnippets } from "../../../src/adapters/content-server/fts-json.js";

describe("parseFtsMatches", () => {
  it("names a Book without metadata by its id, with no authors", () => {
    expect(parseFtsMatches({ results: [{ book_id: 7 }], metadata: { 7: { title: 3, authors: null } } })).toEqual({
      books: [{ id: 7, title: "Book 7", authors: [] }],
      indexing: { left: 0, total: 0 },
    });
  });

  it("reads a missing metadata map and a missing or malformed indexing status as empty", () => {
    expect(parseFtsMatches({ results: [{ book_id: 7 }], indexing_status: { left: -1, total: "9" } })).toEqual({
      books: [{ id: 7, title: "Book 7", authors: [] }],
      indexing: { left: 0, total: 0 },
    });
  });

  it.each([[{ results: ["8"] }], [{ results: [{ book_id: 1.5 }] }], [{ metadata: {} }], ["results"]])(
    "refuses a body it cannot read: %j",
    (json) => {
      expect(parseFtsMatches(json)).toBeUndefined();
    },
  );
});

describe("parseFtsSnippets", () => {
  it("gives the Book's snippet texts, dropping empty ones", () => {
    expect(parseFtsSnippets({ snippets: { 8: [{ text: "a" }, { text: "" }, { text: "b" }] } }, 8)).toEqual(["a", "b"]);
  });

  it("gives no snippets for a Book Calibre does not list", () => {
    expect(parseFtsSnippets({ snippets: {} }, 8)).toEqual([]);
  });

  it.each([
    [{}],
    [{ snippets: [] }],
    [{ snippets: { 8: "a" } }],
    [{ snippets: { 8: ["a"] } }],
    [{ snippets: { 8: [{ text: 1 }] } }],
  ])("refuses a body it cannot read: %j", (json) => {
    expect(parseFtsSnippets(json, 8)).toBeUndefined();
  });
});

describe("parseFtsMatches beyond the common shapes", () => {
  it("keeps a Book whose id is 0", () => {
    expect(parseFtsMatches({ results: [{ book_id: 0 }] })).toEqual({
      books: [{ id: 0, title: "Book 0", authors: [] }],
      indexing: { left: 0, total: 0 },
    });
  });

  it("reads how many Books are left to index and their total", () => {
    expect(parseFtsMatches({ results: [], indexing_status: { left: 3, total: 9 } })).toEqual({
      books: [],
      indexing: { left: 3, total: 9 },
    });
  });

  it("refuses a null body", () => {
    expect(parseFtsMatches(null)).toBeUndefined();
  });
});

describe("parseFtsSnippets beyond the common shapes", () => {
  it.each([[{ snippets: null }], [{ snippets: { 8: [{ text: "a" }, { text: 1 }] } }]])(
    "refuses a body it cannot read: %j",
    (json) => {
      expect(parseFtsSnippets(json, 8)).toBeUndefined();
    },
  );
});
