// What the model reads when a Passage Cursor is refused (#148): why, and that a search without a
// cursor goes on.
import { describe, expect, it } from "vitest";
import { describeInvalidPassageCursor } from "../../../src/domain/passages/book-passages.js";

describe("describeInvalidPassageCursor", () => {
  it.each([
    ["unreadable", /^This cursor was not issued by calibre_search_in_book/],
    ["other_search", /^This cursor continues another search/],
    ["text_changed", /^The Book's text changed since this cursor was issued/],
  ] as const)("says why a %s cursor was refused, and to search again without one", (reason, why) => {
    const text = describeInvalidPassageCursor({ code: "invalid_cursor", reason });
    expect(text).toMatch(why);
    expect(text).toMatch(/To go on, search again without a cursor\.$/);
  });
});
