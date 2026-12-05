// The search Cursor round-trips any Library and expression, and no string makes decoding throw.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BOOK_SORTS } from "../../../src/domain/book/search.js";
import { decodeSearchCursor, encodeSearchCursor } from "../../../src/domain/book/search-cursor.js";

describe("search cursor", () => {
  it("decodes to the position it was made from, for any text", () => {
    fc.assert(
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

  // #179: a Cursor issued before the sort existed continues the list by title it came from.
  it("reads a Cursor without a sort as one of the list by title", () => {
    const before = Buffer.from(JSON.stringify({ v: 1, l: "My_Books", q: "tags:python", o: 20 })).toString("base64url");
    expect(decodeSearchCursor(before)).toEqual({
      libraryId: "My_Books",
      query: "tags:python",
      offset: 20,
      sort: "title",
    });
  });

  it("refuses a Cursor whose sort this server does not have", () => {
    const token = Buffer.from(JSON.stringify({ v: 1, l: "My_Books", q: "", o: 0, s: "oldest" })).toString("base64url");
    expect(decodeSearchCursor(token)).toBeUndefined();
  });

  it("refuses rather than throws on any other string", () => {
    fc.assert(
      fc.property(fc.string(), (token) => {
        expect(() => decodeSearchCursor(token)).not.toThrow();
      }),
    );
  });
});
