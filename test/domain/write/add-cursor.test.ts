// The texts calibre_add_books gives for a refused Cursor of a Folder import (#572, ADR-0047), and the
// Confirmation a Cursor carries (#574).
import { describe, expect, it } from "vitest";
import { encodeCursor } from "../../../src/domain/kernel/cursor.js";
import {
  decodeAddCursor,
  describeInvalidAddCursor,
  encodeAddCursor,
  type AddCursorReason,
} from "../../../src/domain/write/add-cursor.js";

describe("a refused Cursor of a Folder import", () => {
  it.each<[AddCursorReason, RegExp]>([
    ["other_library", /another Library\. Pass only the cursor, or the library_id it came from\./],
    ["other_folder", /another folder\. Pass only the cursor, or the folder it came from/],
    ["other_options", /another allow_duplicate\. Pass only the cursor/],
  ])("says why it was refused as %s", (reason, text) => {
    expect(describeInvalidAddCursor({ code: "invalid_cursor", reason })).toMatch(text);
  });
});

// Added after the #574 mutation run: the Confirmation a Cursor carries comes back as it went in, and a
// Cursor whose Confirmation is not text is no Cursor this server wrote.
describe("a Cursor that carries a Confirmation", () => {
  const position = {
    libraryId: "test-library",
    folder: "/books/Big",
    after: "Papers/p03.pdf",
    totals: { added: 3, duplicate: 0, refused: 0, unconfirmed: 0, noText: 0 },
    unconfirmed: [],
    allowDuplicate: false,
  };

  it("gives the Confirmation back, and none when it carried none", () => {
    expect([
      decodeAddCursor(encodeAddCursor({ ...position, confirmation: "payload.sig" })),
      decodeAddCursor(encodeAddCursor(position)),
    ]).toEqual([{ ...position, confirmation: "payload.sig" }, position]);
  });

  it("is refused when its Confirmation is not text", () => {
    const fields = { l: "test-library", f: "/books/Big", a: "x.pdf", t: [0, 0, 0, 0, 0, 0], u: [], d: false, c: 7 };

    expect(decodeAddCursor(encodeCursor("calibre_add_books", fields))).toEqual({
      code: "invalid_cursor",
      reason: "unreadable",
    });
  });
});
