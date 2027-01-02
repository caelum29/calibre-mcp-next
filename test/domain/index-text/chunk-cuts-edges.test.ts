// The edges of the cutting (#988) that the Old server's tests leave open: characters that may not be split, a window
// too small for one character, and an overlap as long as a window.
import { describe, expect, it } from "vitest";
import { chunkForEmbedding } from "../../../src/domain/index-text/chunk-cuts.js";

const spans = (...args: Parameters<typeof chunkForEmbedding>) =>
  chunkForEmbedding(...args).map(({ charStart, charEnd }) => [charStart, charEnd]);

describe("chunkForEmbedding at its edges", () => {
  it.each([
    ["first", "\u{10000}"],
    ["last", "\u{10FFFF}"],
  ])("splits no character past the basic plane: the %s one", (_, char) => {
    expect(spans(char.repeat(5), { budget: 5 })).toEqual([
      [0, 4],
      [4, 8],
      [8, 10],
    ]);
  });

  it("moves on by one character when each is over the budget", () => {
    expect(spans("xyz", { budget: 1, lengthFn: (s) => s.length * 5 })).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
  });

  it("takes an overlap past the budget as one character less than it, and ends with the text", () => {
    expect(spans("x".repeat(8), { budget: 5, overlap: 50 })).toEqual([
      [0, 5],
      [1, 6],
      [2, 7],
      [3, 8],
    ]);
  });

  it.each([
    { overlap: 6, why: "as long as" },
    { overlap: 8, why: "longer than" },
  ])("leaves out an overlap $why the window before", ({ overlap }) => {
    expect(spans("aaaaa bbbbb ccccc", { budget: 10, overlap })).toEqual([
      [0, 6],
      [6, 12],
      [12, 17],
    ]);
  });
});
