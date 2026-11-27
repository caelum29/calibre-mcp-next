// Edges of the normalisation plumbing the old tests do not reach: a rule regex that can match
// nothing, a zero-length insertion, and mapping a raw position forward to the Book text.
import { describe, expect, it } from "vitest";
import { insertionEdits, toCleaned } from "../../../../src/domain/book-text/offset-map.js";
import { replaceMatches } from "../../../../src/domain/book-text/normalise/rules.js";

describe("normalisation edges", () => {
  it("steps over empty matches instead of looping", () => {
    expect(replaceMatches("ab", /x*/g, () => "y")).toEqual({ text: "ab", edits: [] });
  });

  it("records no edit for a zero-length insertion", () => {
    expect(insertionEdits([{ at: 2, length: 0 }])).toEqual([]);
  });

  it("maps a raw position after a ligature forward to the Book text", () => {
    // raw "ﬁx" became "fix": raw 1 ("x") is Book text 2
    expect(toCleaned({ edits: [{ inStart: 0, inEnd: 1, outStart: 0, outEnd: 2 }] }, 1)).toBe(2);
  });
});
