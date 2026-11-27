// Format preference and the empty-text reason, ported unchanged from calibre-mcp (ADR-0017).
import { describe, it, expect } from "vitest";
import { chooseExtractFormat, noTextReason } from "../../../src/domain/book-text/extract-format.js";

describe("chooseExtractFormat", () => {
  it("prefers epub over pdf when both exist", () => {
    expect(chooseExtractFormat(["pdf", "epub"])).toBe("epub");
  });
  it("honors an explicit, available preference", () => {
    expect(chooseExtractFormat(["pdf", "epub"], "pdf")).toBe("pdf");
  });
  it("ignores an unavailable preference and falls back", () => {
    expect(chooseExtractFormat(["pdf"], "mobi")).toBe("pdf");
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
