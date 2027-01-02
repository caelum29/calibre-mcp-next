// Edges of the normalisation plumbing the old tests do not reach: a rule regex that can match
// nothing, a zero-length insertion, and mapping a raw position forward to the Book text.
import { describe, expect, it } from "vitest";
import { insertionEdits, toCleaned, toCleanedInOrder } from "../../../../src/domain/book-text/offset-map.js";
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

  it("maps raw positions asked in order as it maps them one by one", () => {
    // a deletion, a widening (ﬁ became fi) and a narrowing (&lt; became <), with text around each
    const edits = [
      { inStart: 1, inEnd: 3, outStart: 1, outEnd: 1 },
      { inStart: 5, inEnd: 6, outStart: 3, outEnd: 5 },
      { inStart: 8, inEnd: 12, outStart: 7, outEnd: 8 },
    ];
    const inOrder = toCleanedInOrder(edits);
    const walked = Array.from({ length: 15 }, (_, rawPos) => inOrder(rawPos));
    expect(walked).toEqual([0, 1, 1, 1, 2, 3, 5, 6, 7, 8, 8, 8, 8, 9, 10]);
    expect(walked).toEqual(walked.map((_, rawPos) => toCleaned({ edits }, rawPos)));
  });
});
