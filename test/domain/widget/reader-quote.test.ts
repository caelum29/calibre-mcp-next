// What calibre_reader answers of the quote and of the offset's place on its PDF page (ADR-0054, #779).
import { describe, expect, it } from "vitest";
import { readerQuote } from "../../../src/domain/widget/reader-quote.js";

/** Two pages; the second has 6 letters and digits, 4 of them before `cd`, among punctuation and spaces. */
const TEXT = "First page.\fab, - 12 | cd!\f";

describe("readerQuote (#779)", () => {
  it("measures the offset as a share of its page's letters and digits", () => {
    expect(readerQuote({ offset: TEXT.indexOf("cd") }, TEXT)).toEqual({
      quote: "cd!",
      ownQuote: true,
      offsetShare: 4 / 6,
    });
  });

  it("keeps the model's highlight over the Book text at the offset, and measures the offset for it too", () => {
    expect(readerQuote({ offset: TEXT.indexOf("cd"), highlight: "12" }, TEXT)).toEqual({
      quote: "12",
      ownQuote: false,
      offsetShare: 4 / 6,
    });
  });

  it("gives a share of 0 on a page without a letter or a digit", () => {
    expect(readerQuote({ offset: 2 }, "- - - -\f")).toMatchObject({ offsetShare: 0 });
  });

  it("gives no quote and no share for an offset when the Book text could not be had", () => {
    expect(readerQuote({ offset: 4 }, null)).toEqual({ quote: null, ownQuote: false, offsetShare: null });
  });
});
