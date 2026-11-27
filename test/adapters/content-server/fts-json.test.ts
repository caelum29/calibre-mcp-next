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
