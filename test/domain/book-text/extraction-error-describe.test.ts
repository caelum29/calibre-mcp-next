// What the model reads for each way a Format gave no Book text (#21: calibre_read_book is the
// first tool to show these): the cause and a next step, and no retry where retrying cannot help.
import { describe, expect, it } from "vitest";
import {
  describeExtractionError,
  isExtractionError,
  type ExtractionError,
} from "../../../src/domain/book-text/extraction-error.js";

describe("describeExtractionError", () => {
  it.each<[ExtractionError, string[]]>([
    [{ code: "no_extractable_format", retryable: false, formats: ["CBZ", "XLSX"] }, ["CBZ, XLSX", "no Format"]],
    [
      { code: "no_text_layer", retryable: false, format: "pdf", reason: "it may be a scan" },
      ["PDF", "it may be a scan"],
    ],
    [{ code: "file_encrypted", retryable: false, format: "epub" }, ["EPUB", "encrypted", "another Format"]],
    [
      { code: "file_corrupted", retryable: false, format: "pdf", detail: "xref broken" },
      ["xref broken", "another Format"],
    ],
    [
      { code: "extraction_failed", retryable: false, format: "mobi", detail: "boom" },
      ["MOBI", "boom", "another Format"],
    ],
    [{ code: "conversion_timeout", retryable: true, format: "pdf", seconds: 120 }, ["120 s", "try again"]],
    [{ code: "conversion_aborted", retryable: true, format: "epub" }, ["EPUB", "shutting down", "Try again"]],
    [{ code: "converter_missing", retryable: false, format: "pdf", converter: "pdftotext" }, ["pdftotext", "poppler"]],
    [
      { code: "converter_missing", retryable: false, format: "epub", converter: "ebook-convert" },
      ["ebook-convert", "Calibre"],
    ],
    [
      { code: "converter_missing", retryable: false, format: "pdf", converter: "pdfimages" },
      ["Figures of a PDF", "pdfimages", "poppler", "can still be read"],
    ],
    [
      { code: "converter_missing", retryable: false, format: "pdf", converter: "pdftoppm" },
      ["page of a PDF", "pdftoppm", "poppler", "can still be read"],
    ],
  ])("names the cause and the next step for %j", (error, parts) => {
    const message = describeExtractionError(error);
    for (const part of parts) expect(message).toContain(part);
    if (!error.retryable) expect(message).not.toMatch(/try again|retry/i);
  });
});

describe("describeExtractionError of a converter that was killed or did not start (#962)", () => {
  const stopped = { code: "extraction_failed", retryable: true, format: "mobi", detail: "spawn EACCES" } as const;

  it("says that it stopped and to try again, and no longer that the conversion failed", () => {
    const message = describeExtractionError(stopped);
    expect(message).toMatch(/^Converting the MOBI file to text stopped .*\(spawn EACCES\)\. Try again/);
    expect(message).not.toContain("failed");
  });
});

describe("isExtractionError", () => {
  it("tells an aborted conversion from a Content Server failure", () => {
    expect(isExtractionError({ code: "conversion_aborted", retryable: true, format: "epub" })).toBe(true);
    expect(isExtractionError({ code: "unreachable" })).toBe(false);
  });
});
