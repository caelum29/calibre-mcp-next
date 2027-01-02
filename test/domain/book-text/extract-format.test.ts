// Format preference and the empty-text reason, from calibre-mcp (ADR-0017); a missing asked Format is refused (#867).
import { describe, it, expect } from "vitest";
import { chooseExtractFormat, noTextReason, whyNoFormat } from "../../../src/domain/book-text/extract-format.js";

describe("chooseExtractFormat", () => {
  it("prefers epub over pdf when both exist", () => {
    expect(chooseExtractFormat(["pdf", "epub"])).toBe("epub");
  });
  it("honors an explicit, available preference", () => {
    expect(chooseExtractFormat(["pdf", "epub"], "pdf")).toBe("pdf");
  });
  it("chooses no other Format for one that was asked and is not there (#867)", () => {
    expect(chooseExtractFormat(["pdf"], "mobi")).toBeUndefined();
  });
  it.each(["", "  "])("takes the preference order for a blank preference (%j)", (blank) => {
    expect(chooseExtractFormat(["pdf", "epub"], blank)).toBe("epub");
  });
  it("returns undefined when nothing is extractable", () => {
    expect(chooseExtractFormat(["cbz", "djvu"])).toBeUndefined();
  });
  it("extracts a markdown-only book (#12)", () => {
    expect(chooseExtractFormat(["md"])).toBe("md");
  });
  it("accepts Calibre's other markdown spelling", () => {
    expect(chooseExtractFormat(["markdown"])).toBe("markdown");
  });
  it("prefers markdown over pdf — headings survive the conversion", () => {
    expect(chooseExtractFormat(["pdf", "md"])).toBe("md");
  });
  it("still prefers epub over markdown", () => {
    expect(chooseExtractFormat(["md", "epub"])).toBe("epub");
  });
  it("extracts an ODT-only book (#132)", () => {
    expect(chooseExtractFormat(["odt"])).toBe("odt");
  });
  it("ranks odt right after docx (both word-processor formats)", () => {
    expect(chooseExtractFormat(["fb2", "odt"])).toBe("odt");
    expect(chooseExtractFormat(["odt", "docx"])).toBe("docx");
  });
  it("leaves spreadsheets (ods) unsupported", () => {
    expect(chooseExtractFormat(["ods"])).toBeUndefined();
  });
});

describe("noTextReason", () => {
  it("blames OCR for an empty pdf", () => {
    expect(noTextReason("pdf")).toContain("no OCR");
  });
  it("calls an empty markdown file empty, not image-only", () => {
    expect(noTextReason("md")).toBe("the MD file is empty or holds no readable text");
  });
  it("blames the text layer for an empty epub", () => {
    expect(noTextReason("epub")).toContain("no extractable text layer");
  });
});

describe("whyNoFormat", () => {
  const book = { bookId: 5, formats: ["CBZ"] };

  it("names the asked Format as asked (#867)", () => {
    expect(whyNoFormat(book, "Pdf")).toEqual({ code: "format_not_found", bookId: 5, format: "Pdf", formats: ["CBZ"] });
  });
  it.each([undefined, "", "  "])("says no Format has a text when none was named (%j)", (blank) => {
    expect(whyNoFormat(book, blank)).toEqual({ code: "no_extractable_format", retryable: false, formats: ["CBZ"] });
  });
});
