// The window chunker never splits an astral character (#21 review): a window edge that falls
// between the two UTF-16 halves of one character backs off by one, so no window ends with a lone
// high surrogate, none starts with a lone low one, and following the windows gives the text back.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { chunkText } from "../../../src/domain/reading/content-chunk.js";

const LONE_HIGH_AT_END = /[\uD800-\uDBFF]$/;
const LONE_LOW_AT_START = /^[\uDC00-\uDFFF]/;

/** Every window from the start, each continuing at the previous one's end. */
function walk(text: string, maxChars: number, sentenceAware: boolean): string[] {
  const windows: string[] = [];
  let offset = 0;
  for (let calls = 0; calls <= text.length; calls++) {
    const chunk = chunkText(text, { offset, maxChars, sentenceAware });
    windows.push(chunk.slice);
    if (!chunk.hasMore) break;
    offset = chunk.end;
  }
  return windows;
}

describe("chunkText at an astral character", () => {
  it("ends the window before an emoji whose halves straddle the edge", () => {
    const text = `${"a".repeat(9)}😀b`;
    expect(walk(text, 10, false)).toEqual(["a".repeat(9), "😀b"]);
    expect(walk(text, 10, true)).toEqual(["a".repeat(9), "😀b"]);
  });

  it("for any text of astral and plain characters, no window splits a character and the windows give the text back", async () => {
    const unit = fc.constantFrom("a", " ", ".", "\n", "é", "😀", "𝄞", "𠜎", "👍🏽");
    await fc.assert(
      fc.property(
        fc.record({
          text: fc.string({ unit, minLength: 1, maxLength: 400 }),
          maxChars: fc.integer({ min: 2, max: 40 }),
          sentenceAware: fc.boolean(),
        }),
        ({ text, maxChars, sentenceAware }) => {
          const windows = walk(text, maxChars, sentenceAware);
          for (const w of windows) {
            expect(w).not.toMatch(LONE_HIGH_AT_END);
            expect(w).not.toMatch(LONE_LOW_AT_START);
          }
          expect(windows.join("")).toBe(text);
        },
      ),
    );
  });
});
