// Domain seam (#713, ADR-0051, ADR-0010): the Reader tools' text, word for word, since a model acts on
// each line: the page and its read offset, the Handle line, and each refusal with its next call.
import { describe, expect, it } from "vitest";
import {
  describeInvalidReaderHandle,
  describeNoPdf,
  describePageOutOfRange,
  describeReaderFileChanged,
  formatShownBook,
  readerFileUri,
  type ShownBook,
} from "../../../src/domain/widget/reader-text.js";

const shown: ShownBook = {
  libraryId: "My_Books",
  book: { id: 42, title: "Fluent Python", authors: ["Luciano Ramalho"] },
  format: "PDF",
  page: 2,
  pages: { count: 3, span: { start: 37, end: 109 } },
};

const bare = (value: string) => value;

describe("formatShownBook", () => {
  it("names the Library, the Book, the Format, the page with its read offset, and the Handle", () => {
    expect(formatShownBook(shown, "abc.def", bare)).toBe(
      [
        "Showing in the Reader, Library My_Books:",
        "- Book 42: Fluent Python — Luciano Ramalho",
        "Format: PDF",
        "PDF page 2 of 3. Its text runs from offset 37 up to offset 109, not included, of the PDF's Book text: " +
          "calibre_read_book with format=PDF and offset=37 reads it.",
        "Widget handle: abc.def",
      ].join("\n"),
    );
  });

  it("has no Handle line when no Handle could be signed", () => {
    expect(formatShownBook(shown, null, bare).split("\n")).toHaveLength(4);
  });

  it("says the page count is unknown, and that calibre_read_book cannot read the page", () => {
    expect(formatShownBook({ ...shown, page: 250, pages: null }, null, bare).split("\n")[3]).toBe(
      "PDF page 250, page count unknown: the PDF's Book text could not be had, so calibre_read_book cannot read this page.",
    );
  });
});

describe("the Reader's refusals", () => {
  it("names the Formats a Book without PDF has, and calibre_read_book", () => {
    expect(describeNoPdf({ code: "format_not_found", bookId: 7, formats: ["EPUB", "MOBI"] })).toBe(
      "Book 7 has no PDF; it has EPUB, MOBI. The Reader shows PDF only for now: read the Book's text with calibre_read_book instead.",
    );
  });

  it("says a Book has no Format at all", () => {
    expect(describeNoPdf({ code: "format_not_found", bookId: 7, formats: [] })).toContain("it has no Format.");
  });

  it("names the pages to ask for", () => {
    expect(describePageOutOfRange({ code: "invalid_position", page: 4, pageCount: 3 })).toBe(
      "The PDF has 3 pages; page 4 is not one of them. Call calibre_show_book with a page from 1 to 3.",
    );
  });

  it("says pages start at 1 when the page count is unknown", () => {
    expect(describePageOutOfRange({ code: "invalid_position", page: 0, pageCount: null })).toBe(
      "Page 0 is not a page: pages start at 1. Call calibre_show_book with page 1 or more.",
    );
  });

  it("names no page to ask for when the PDF file has no bytes", () => {
    expect(describePageOutOfRange({ code: "invalid_position", page: 1, pageCount: 0 })).toBe(
      "The Book's PDF file has no bytes, so the Reader has no page to show. Read the Book's text with calibre_read_book.",
    );
  });

  it("tells a changed file from a Handle this server did not issue", () => {
    expect([describeReaderFileChanged(), describeInvalidReaderHandle()]).toEqual([
      "The Book's file changed since it was opened. Call calibre_show_book again to open the Book anew.",
      "This handle was not issued by calibre_show_book on this server, or was changed. " +
        "Call calibre_show_book again and pass the widget_handle its result gives.",
    ]);
  });
});

describe("readerFileUri", () => {
  it("names the Library, escaped, the Book and the Format", () => {
    expect(readerFileUri({ libraryId: "My Books", bookId: 42, format: "PDF" })).toBe(
      "calibre-mcp://reader/My%20Books/42/PDF",
    );
  });
});
