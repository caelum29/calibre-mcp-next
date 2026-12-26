// Normalising is a fixed point (ADR-0018): already normalised text comes back unchanged, so a Book
// text read from the cache and normalised again never shifts an offset. Also the one character-clean
// helper (calibre-mcp #718) that short strings outside Book text use.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  CHARACTER_RULES,
  characterClean,
  normaliseText,
  ruleSetsFor,
} from "../../../src/domain/book-text/normalise.js";

// Characters the rules act on, mixed into arbitrary text so the generator hits them often.
const TRICKY = [
  "­",
  "-",
  "‐",
  "\n",
  "\f",
  "\r",
  "\t",
  " ",
  "   ",
  " ",
  "​",
  " ",
  "ﬁ",
  "²",
  "№",
  "*",
  "**",
  "`",
  "```",
  "\\",
  "#",
  "a",
  "B",
  "я",
  "Ж",
  ".",
  "(",
];
const text = fc
  .array(fc.oneof(fc.constantFrom(...TRICKY), fc.string({ unit: "grapheme", maxLength: 4 })), { maxLength: 40 })
  .map((parts) => parts.join(""));

// The character rule set only (the pdftotext path). The EPUB artefact rules unescape Markdown, so
// their output can read as Markdown again; normalise-epub-once.test.ts pins that on purpose
// (Artem decided, 2026-11-26).
describe("normaliseText", () => {
  it("is a fixed point for pdftotext output", async () => {
    const sets = ruleSetsFor("pdftotext");
    await fc.assert(
      fc.property(text, (raw) => {
        const once = normaliseText(raw, sets).text;
        expect(normaliseText(once, sets).text).toBe(once);
      }),
      { numRuns: 500 },
    );
  });
});

describe("characterClean", () => {
  it("applies the character rules: ligature, soft hyphen, no-break space", () => {
    expect(characterClean("e­co ﬁnal x")).toBe("eco final x");
  });

  it("returns printable ASCII unchanged", () => {
    expect(characterClean("Plain text, 42 (ok).")).toBe("Plain text, 42 (ok).");
  });

  it("gives the same text as the character rule set, for any input", async () => {
    await fc.assert(
      fc.property(text, (raw) => {
        expect(characterClean(raw)).toBe(normaliseText(raw, [CHARACTER_RULES]).text);
      }),
    );
  });
});
