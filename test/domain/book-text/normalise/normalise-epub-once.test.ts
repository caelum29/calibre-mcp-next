// The EPUB artefact rules are not a fixed point, on purpose (Artem decided, 2026-11-26): they
// unescape Markdown, and the ported calibre-mcp #560 tests pin that a literal star or backslash comes
// out bare, which a second pass then reads as Markdown. The normaliser runs once on the converter's
// output, so the cache is unaffected. Making these rules idempotent must change this test visibly.
import { describe, expect, it } from "vitest";
import { normaliseText, ruleSetsFor } from "../../../../src/domain/book-text/normalise.js";

const epub = (text: string): string => normaliseText(text, ruleSetsFor("ebook-convert")).text;

describe("EPUB artefact rules, run twice", () => {
  it("turn escaped stars into stars, and a second pass into emphasis removed", () => {
    const once = epub(String.raw`\*x\*`);
    expect([once, epub(once)]).toEqual(["*x*", "x"]);
  });

  it("turn an escaped backslash before a dash into one backslash, and a second pass into the dash", () => {
    // fast-check's counterexample, seed -1136283492
    const once = epub(String.raw`\\-`);
    expect([once, epub(once)]).toEqual([String.raw`\-`, "-"]);
  });
});
