// The edges of the metadata text (#988) that the Old server's tests leave open: what is trimmed, and where a long
// text of Comments is cut.
import { describe, expect, it } from "vitest";
import { BLURB_MAX_CHARS, bookMetadataText } from "../../../src/domain/index-text/metadata-text.js";

const book = { title: " The harbour light ", authors: [], tags: [] };

const commentsOf = (comments: string) => bookMetadataText({ ...book, comments }).text.split("\n\n")[1];

describe("bookMetadataText", () => {
  it("trims each field", () => {
    expect(bookMetadataText(book)).toEqual({ text: "The harbour light", blurbChars: 0 });
  });

  it("keeps Comments of exactly the limit whole", () => {
    const comments = `a ${"x".repeat(BLURB_MAX_CHARS - 2)}`;
    expect(commentsOf(comments)).toBe(comments);
  });

  it("cuts inside no word, and an emoji earlier on loses nothing", () => {
    // 1 + 8 characters a word, the emoji counts two: the limit falls inside a word
    const words = Array.from({ length: 224 }, () => "lantern");
    expect(commentsOf(`😀 ${"lantern ".repeat(300)}`)).toBe(["😀", ...words].join(" "));
  });
});
