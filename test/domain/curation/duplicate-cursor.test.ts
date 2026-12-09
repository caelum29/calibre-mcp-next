// The Cursor of a calibre_find_duplicates run (#490): which tokens it reads, what a call may repeat
// with it, and what the model reads when one is refused.
import { describe, expect, it } from "vitest";
import {
  continueDuplicateCursor,
  decodeDuplicateCursor,
  describeInvalidDuplicateCursor,
  encodeDuplicateCursor,
} from "../../../src/domain/curation/duplicate-cursor.js";
import { encodeCursor } from "../../../src/domain/kernel/cursor.js";

const POSITION = { libraryId: "My_Books", query: "", bookIds: [3, 8], after: 8 };
const UNREADABLE = { code: "invalid_cursor", reason: "unreadable" };

describe("decodeDuplicateCursor", () => {
  it("reads back the position it encoded", () => {
    expect(decodeDuplicateCursor(encodeDuplicateCursor(POSITION))).toEqual(POSITION);
  });

  it.each([
    ["a Library that is not text", { l: 1, q: "", b: [], a: 0 }],
    ["a query that is not text", { l: "My_Books", q: 1, b: [], a: 0 }],
    ["a negative position", { l: "My_Books", q: "", b: [], a: -1 }],
    ["book_ids that are not a list", { l: "My_Books", q: "", b: 3, a: 0 }],
    ["book_ids that are not ids", { l: "My_Books", q: "", b: ["3"], a: 0 }],
  ])("refuses a token with %s as unreadable", (_what, fields) => {
    expect(decodeDuplicateCursor(encodeCursor("calibre_find_duplicates", fields))).toEqual(UNREADABLE);
  });
});

describe("continueDuplicateCursor", () => {
  const token = encodeDuplicateCursor(POSITION);

  it("continues a call that repeats nothing, or the same book_ids in another order", () => {
    expect(continueDuplicateCursor(token, {})).toEqual({ ok: true, value: POSITION });
    expect(continueDuplicateCursor(token, { bookIds: [8, 3, 8] })).toEqual({ ok: true, value: POSITION });
  });

  it("refuses a call that repeats other book_ids or a query", () => {
    const otherRun = { ok: false, error: { code: "invalid_cursor", reason: "other_run" } };
    expect(continueDuplicateCursor(token, { bookIds: [3] })).toEqual(otherRun);
    expect(continueDuplicateCursor(token, { query: "tags:x" })).toEqual(otherRun);
  });
});

describe("describeInvalidDuplicateCursor", () => {
  it("tells the model why each refusal happened and how to go on", () => {
    expect(describeInvalidDuplicateCursor({ code: "invalid_cursor", reason: "unreadable" })).toBe(
      "This cursor was not issued by this server, or by an older version of it. Pass the cursor exactly as the last result gave it, or call calibre_find_duplicates again without one.",
    );
    expect(describeInvalidDuplicateCursor({ code: "invalid_cursor", reason: "other_run" })).toBe(
      "This cursor continues a different run (another query, book_ids or library_id). Pass only the cursor, or the same arguments it came from, or call calibre_find_duplicates again without one.",
    );
  });
});
