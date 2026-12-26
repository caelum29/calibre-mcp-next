// The search Cursor round-trips any Library and expression, and no string makes decoding throw.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BOOK_SORTS } from "../../../src/domain/book/search.js";
import { decodeSearchCursor, encodeSearchCursor } from "../../../src/domain/book/search-cursor.js";

/** What a decoder gives for a token it did not issue as it is. */
const UNREADABLE = { code: "invalid_cursor", reason: "unreadable" } as const;

/** A hand-made token of an empty search in My_Books from its start, its sort `s`. */
const token = (s: unknown) =>
  Buffer.from(JSON.stringify({ k: "calibre_find_books", l: "My_Books", q: "", o: 0, s })).toString("base64url");

describe("search cursor", () => {
  it("decodes to the position it was made from, for any text", async () => {
    await fc.assert(
      fc.property(
        fc.record({
          libraryId: fc.string({ unit: "grapheme" }),
          query: fc.string({ unit: "grapheme" }),
          offset: fc.nat(),
          sort: fc.constantFrom(...BOOK_SORTS),
        }),
        (position) => {
          expect(decodeSearchCursor(encodeSearchCursor(position))).toEqual(position);
        },
      ),
    );
  });

  it("is URL-safe, so a client cannot mangle it in transit", () => {
    const token = encodeSearchCursor({ libraryId: "My Books", query: 'tags:"питон" ??>>', offset: 20, sort: "newest" });
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  // #389: a Cursor issued before the kind names no tool, so it is refused once and the search starts again.
  it.each([
    ["without a sort (before #179)", { v: 1, l: "My_Books", q: "tags:python", o: 20 }],
    ["with a sort", { v: 1, l: "My_Books", q: "tags:python", o: 20, s: "newest" }],
  ])("refuses a Cursor issued before the kind, %s", (_title, before) => {
    const token = Buffer.from(JSON.stringify(before)).toString("base64url");
    expect(decodeSearchCursor(token)).toEqual(UNREADABLE);
  });

  // #392: any Field name is a Sort (Calibre says which exist), so only a malformed one is refused here.
  it("refuses a Cursor whose sort this server does not have", () => {
    const token = Buffer.from(
      JSON.stringify({ k: "calibre_find_books", l: "My_Books", q: "", o: 0, s: "pubdate,,title" }),
    ).toString("base64url");
    expect(decodeSearchCursor(token)).toEqual(UNREADABLE);
  });

  it.each([
    ["a Library that is not a string", { l: 3 }],
    ["a query that is not a string", { q: null }],
    ["a negative offset", { o: -1 }],
  ])("refuses a Cursor with %s", (_title, bad) => {
    const fields = { k: "calibre_find_books", l: "My_Books", q: "", o: 0, s: "title", ...bad };
    expect(decodeSearchCursor(Buffer.from(JSON.stringify(fields)).toString("base64url"))).toEqual(UNREADABLE);
  });

  // #392: a Cursor keeps its Sort in the parsed form it was issued with.
  it("decodes a Field Sort in its parsed form, and refuses one that is not or is no string", () => {
    expect(decodeSearchCursor(token("-pubdate,title"))).toEqual({
      libraryId: "My_Books",
      query: "",
      offset: 0,
      sort: "-pubdate,title",
    });
    expect(decodeSearchCursor(token("-pubdate, title"))).toEqual(UNREADABLE);
    expect(decodeSearchCursor(token(3))).toEqual(UNREADABLE);
  });

  it("refuses rather than throws on any other string", async () => {
    await fc.assert(
      fc.property(fc.string(), (token) => {
        expect(() => decodeSearchCursor(token)).not.toThrow();
      }),
    );
  });
});
