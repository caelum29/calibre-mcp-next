// The character rules are a fixed point (#20): fast-check found an input (seed -1239172352) where
// NFKC turned a symbol into a letter after the hyphen join had run, so a second pass joined a word
// the first pass left split. The join must see the folded characters.
import { describe, expect, it } from "vitest";
import { normaliseText, ruleSetsFor } from "../../../../src/domain/book-text/normalise.js";

const pdf = (text: string): string => normaliseText(text, ruleSetsFor("pdftotext")).text;

describe("character rules, run twice", () => {
  it("join a line-end hyphen after a symbol NFKC folds into a letter in one pass", () => {
    // ㉠ (circled Hangul, a symbol) folds to the letter ᄀ; ﬁ folds to fi
    const once = pdf("㉠‐\nﬁ");
    expect([once, pdf(once)]).toEqual(["ᄀfi", "ᄀfi"]);
  });

  it("join after a circled Latin letter, which NFKC folds to a plain one", () => {
    expect(pdf("Ⓐ-\nb")).toBe("Ab");
  });
});
