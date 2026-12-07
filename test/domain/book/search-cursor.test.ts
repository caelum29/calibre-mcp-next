// Whether a calibre_find_books call continues its Cursor's search, and the next page's Cursor (#390):
// a repeated value continues when it is the Cursor's, omitted or blank; another one is refused.
import { describe, expect, it } from "vitest";
import {
  continueSearchCursor,
  decodeSearchCursor,
  encodeSearchCursor,
  nextSearchCursor,
  type SearchPosition,
  type SearchRepeated,
} from "../../../src/domain/book/search-cursor.js";

const POSITION: SearchPosition = { libraryId: "My_Books", query: 'tags:"python"', offset: 20, sort: "newest" };
const TOKEN = encodeSearchCursor(POSITION);
const OTHER_SEARCH = { ok: false, error: { code: "invalid_cursor", reason: "other_search" } };

describe("a find_books call with a Cursor", () => {
  it.each<[string, SearchRepeated]>([
    ["nothing", {}],
    ["the same query and sort", { query: 'tags:"python"', sort: "newest" }],
    ["a blank query", { query: "" }],
    ["a query of spaces", { query: "   " }],
    ["no query and the same sort", { sort: "newest" }],
  ])("continues its search when it repeats %s", (_title, repeated) => {
    expect(continueSearchCursor(TOKEN, repeated)).toEqual({ ok: true, value: POSITION });
  });

  it.each<[string, SearchRepeated]>([
    ["another query", { query: 'tags:"rust"' }],
    ["the query in another case", { query: 'TAGS:"python"' }],
    ["another sort", { sort: "title" }],
    ["a blank query and another sort", { query: "", sort: "title" }],
  ])("is refused as another search when it repeats %s", (_title, repeated) => {
    expect(continueSearchCursor(TOKEN, repeated)).toEqual(OTHER_SEARCH);
  });

  it("is refused as unreadable for a token this server did not issue", () => {
    expect(continueSearchCursor("garbage", {})).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "unreadable" },
    });
  });
});

describe("the next find_books Cursor", () => {
  it("continues a middle page after the Books it showed", () => {
    const next = nextSearchCursor(POSITION, 20, 212);
    expect(next && decodeSearchCursor(next)).toEqual({ ...POSITION, offset: 40 });
  });

  it.each<[string, number, number]>([
    ["the last page", 12, 32],
    ["an empty page", 0, 212],
  ])("is none after %s", (_title, shown, total) => {
    expect(nextSearchCursor(POSITION, shown, total)).toBeNull();
  });
});
