// The search Cursor round-trips any Library and expression, and no string makes decoding throw.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decodeSearchCursor, encodeSearchCursor } from "../../../src/domain/book/search-cursor.js";

describe("search cursor", () => {
  it("decodes to the position it was made from, for any text", () => {
    fc.assert(
      fc.property(
        fc.string({ unit: "grapheme" }),
        fc.string({ unit: "grapheme" }),
        fc.nat(),
        (libraryId, query, offset) => {
          const position = { libraryId, query, offset };
          expect(decodeSearchCursor(encodeSearchCursor(position))).toEqual(position);
        },
      ),
    );
  });

  it("is URL-safe, so a client cannot mangle it in transit", () => {
    const token = encodeSearchCursor({ libraryId: "My Books", query: 'tags:"питон" ??>>', offset: 20 });
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("refuses rather than throws on any other string", () => {
    fc.assert(
      fc.property(fc.string(), (token) => {
        expect(() => decodeSearchCursor(token)).not.toThrow();
      }),
    );
  });
});
