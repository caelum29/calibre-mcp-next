// The texts calibre_add_books gives for a refused Cursor of a Folder import (#572, ADR-0047).
import { describe, expect, it } from "vitest";
import { describeInvalidAddCursor, type AddCursorReason } from "../../../src/domain/write/add-cursor.js";

describe("a refused Cursor of a Folder import", () => {
  it.each<[AddCursorReason, RegExp]>([
    ["other_library", /another Library\. Pass only the cursor, or the library_id it came from\./],
    ["other_folder", /another folder\. Pass only the cursor, or the folder it came from/],
    ["other_options", /another allow_duplicate\. Pass only the cursor/],
  ])("says why it was refused as %s", (reason, text) => {
    expect(describeInvalidAddCursor({ code: "invalid_cursor", reason })).toMatch(text);
  });
});
