// A Book's long text in calibre_get_book (#472): which Fields it gathers, and its lines at the end of
// the text, with the fence legend only when something is fenced.
import { describe, expect, it } from "vitest";
import { longTextsLines, longTextsOf } from "../../../src/domain/book/book-details.js";
import { UNTRUSTED_FENCE_LEGEND, untrustedFence } from "../../../src/domain/book-text/untrusted-fence.js";
import { aBook } from "../../fakes/builders.js";

const fence = untrustedFence("0123abcd");

describe("longTextsOf", () => {
  it("reads a long-text column that does not say how Calibre interprets it as HTML", () => {
    const book = aBook({
      customFields: [{ key: "#notes", name: "Notes", datatype: "comments", value: "<p>Read <b>it</b></p>" }],
    });
    expect(longTextsOf(book, { full: false }).columns).toEqual([
      { key: "#notes", name: "Notes", text: "<p>Read <b>it</b></p>" },
    ]);
  });
});

describe("longTextsLines", () => {
  it("gives the legend before a long-text column's fenced text, even when the Book has no Comments", () => {
    const lines = longTextsLines({ comments: null, columns: [{ key: "#notes", name: "Notes", text: "Dense" }] }, fence);
    expect(lines).toEqual([
      UNTRUSTED_FENCE_LEGEND,
      "Notes (#notes):",
      fence.wrap("Dense"),
      "Comments (the Book's description): —",
    ]);
  });

  it("gives no legend when every long text is empty", () => {
    const lines = longTextsLines({ comments: null, columns: [{ key: "#notes", name: "Notes", text: null }] }, fence);
    expect(lines).toEqual(["Notes (#notes): —", "Comments (the Book's description): —"]);
  });

  it("gives the legend for the Comments alone", () => {
    const lines = longTextsLines(
      { comments: "A guide.", columns: [{ key: "#notes", name: "Notes", text: null }] },
      fence,
    );
    expect(lines).toEqual([
      UNTRUSTED_FENCE_LEGEND,
      "Notes (#notes): —",
      "Comments (the Book's description):",
      fence.wrap("A guide."),
    ]);
  });
});
