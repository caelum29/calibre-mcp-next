// The text layer rule (#307): a PDF whose text is a scan's cover title or watermark, under 200
// non-white-space characters, has no text layer; any other Format with any text has one.
import { describe, expect, it } from "vitest";
import { hasTextLayer } from "../../../src/domain/book-text/text-layer.js";

/** `count` letters in words of ten, with white space of every kind between them. */
const letters = (count: number): string =>
  `${"lighthouse \n\f\t".repeat(Math.floor(count / 10))}${"x".repeat(count % 10)}`;

describe("hasTextLayer", () => {
  it("takes a PDF of 150 characters among white space for no text layer", () => {
    expect(hasTextLayer("pdf", letters(150))).toBe(false);
  });

  it("takes a PDF of 199 characters for no text layer", () => {
    expect(hasTextLayer("pdf", letters(199))).toBe(false);
  });

  it("takes a PDF of 200 characters, a short one-page note, for text", () => {
    expect(hasTextLayer("pdf", letters(200))).toBe(true);
  });

  it("takes a PDF of only white space for no text layer", () => {
    expect(hasTextLayer("pdf", " \n\f\t ")).toBe(false);
  });

  it("takes a short EPUB for text: a short book is not a scan", () => {
    expect(hasTextLayer("epub", "Chapter one.")).toBe(true);
  });

  it("takes an EPUB of only white space for no text layer", () => {
    expect(hasTextLayer("epub", " \n\f ")).toBe(false);
  });
});
