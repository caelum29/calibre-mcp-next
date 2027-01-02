import { describe, expect, it } from "vitest";
import { describeBookNotFound, type BookNotFound } from "../../../src/domain/book/book-details.js";
import { describeExtractionError, type ExtractionError } from "../../../src/domain/book-text/extraction-error.js";
import {
  describeContentServerError,
  type ContentServerError,
} from "../../../src/domain/content-server/content-server-error.js";
import type { InvalidCursor } from "../../../src/domain/kernel/cursor.js";
import type { InLibrary } from "../../../src/domain/library/in-library.js";
import { describeLibraryNotFound, type LibraryNotFound } from "../../../src/domain/library/library-choice.js";
import { describeSharedError, type SharedError } from "../../../src/domain/diagnosis/shared-error.js";

const url = "http://calibre.example.com:8080";

const libraryNotFound: LibraryNotFound = {
  code: "library_not_found",
  reason: "unknown",
  libraryId: "Nope",
  known: ["My_Books", "Papers"],
};
const bookNotFound: BookNotFound = { code: "book_not_found", id: "42", libraryId: "My_Books" };
const converterMissing: ExtractionError = {
  code: "converter_missing",
  retryable: false,
  format: "pdf",
  converter: "pdftotext",
};
const unreachable: ContentServerError = { code: "unreachable", retryable: true, url };

describe("describeSharedError", () => {
  it("describes a Library that is not served as describeLibraryNotFound does, naming the IDs to pass", () => {
    const message = describeSharedError(libraryNotFound);
    expect(message).toBe(describeLibraryNotFound(libraryNotFound));
    expect(message).toContain("Pass library_id as one of these Library IDs: My_Books, Papers");
  });

  it("describes an unknown Book as describeBookNotFound does, pointing at calibre_find_books", () => {
    const message = describeSharedError(bookNotFound);
    expect(message).toBe(describeBookNotFound(bookNotFound));
    expect(message).toContain("Find the Book with calibre_find_books");
  });

  it("describes a Format without Book text as describeExtractionError does, naming the install", () => {
    const message = describeSharedError(converterMissing);
    expect(message).toBe(describeExtractionError(converterMissing));
    expect(message).toContain("brew install poppler");
  });

  it("describes a Content Server failure as describeContentServerError does, naming the setting", () => {
    const message = describeSharedError(unreachable);
    expect(message).toBe(describeContentServerError(unreachable));
    expect(message).toContain("check that CALIBRE_MCP_SERVER_URL points at it");
  });

  it("describes a failure stamped with its Library as the unstamped one", () => {
    const stamped: InLibrary<ContentServerError> = { ...unreachable, libraryId: "My_Books" };
    expect(describeSharedError(stamped)).toBe(describeContentServerError(unreachable));
  });

  it("takes no code that only one tool returns", () => {
    const invalidCursor: InvalidCursor = { code: "invalid_cursor", reason: "unreadable" };
    // @ts-expect-error: invalid_cursor is calibre_find_books' own code, described by its own switch
    const shared: SharedError = invalidCursor;
    expect(shared.code).toBe("invalid_cursor");
  });
});

describe("describeSharedError, a Format the Book does not have (#867)", () => {
  const missing = { code: "format_not_found", bookId: 5, format: "pdf" } as const;

  it("names the asked Format and the Book's, and says what to pass", () => {
    expect(describeSharedError({ ...missing, formats: ["EPUB", "MOBI"] })).toBe(
      "Book 5 has no PDF Format; it has EPUB, MOBI. Pass one of them as format, or omit format.",
    );
  });

  it("says so of a Book without any Format", () => {
    expect(describeSharedError({ ...missing, formats: [] })).toBe(
      "Book 5 has no PDF Format; it has no Format at all, so there is no Book text to read.",
    );
  });
});
