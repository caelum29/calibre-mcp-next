// What a failed read of a Book text is about (#962), as the table of ADR-0063 gives it for every code, and the two
// codes with two causes told apart by a fact they carry.
import { describe, expect, it } from "vitest";
import { causeOfFailure, type BookTextError, type FailureCause } from "../../../src/domain/book-text/failure-cause.js";

const url = "http://localhost:8080";
const pdf = { format: "pdf" } as const;

describe("causeOfFailure", () => {
  it.each<[FailureCause, BookTextError]>([
    ["content_server", { code: "unreachable", retryable: true, url }],
    ["content_server", { code: "login_required", retryable: false, url }],
    ["content_server", { code: "login_refused", retryable: false, url, username: "reader" }],
    ["content_server", { code: "calibre_too_old", retryable: false, url, needed: "9.0" }],
    ["unclear", { code: "server_error", retryable: true, url, status: 503 }],
    ["unclear", { code: "bad_response", retryable: false, url, status: 404 }],
    ["book", { code: "format_file_missing", retryable: false, url, bookId: 1, format: "pdf" }],
    ["book", { code: "no_text_layer", retryable: false, ...pdf, reason: "a scan" }],
    ["book", { code: "file_encrypted", retryable: false, ...pdf }],
    ["book", { code: "file_corrupted", retryable: false, ...pdf, detail: "no xref" }],
    ["book", { code: "no_extractable_format", retryable: false, formats: ["CBZ"] }],
    ["book", { code: "book_not_found", id: "1", libraryId: "My_Books" }],
    ["converter", { code: "converter_missing", retryable: false, ...pdf, converter: "pdftotext" }],
    ["limit", { code: "conversion_timeout", retryable: true, ...pdf, seconds: 120 }],
    ["call", { code: "conversion_aborted", retryable: true, ...pdf }],
    ["call", { code: "format_not_found", bookId: 1, format: "epub", formats: ["PDF"] }],
  ])("is %s for %j", (cause, error) => {
    expect(causeOfFailure(error)).toBe(cause);
  });

  it("tells a download that used up its total from a Calibre that did not answer", () => {
    const timeout = { code: "timeout", retryable: true, url, attempts: 1 } as const;
    expect(causeOfFailure({ ...timeout, stillReceiving: true })).toBe("limit");
    expect(causeOfFailure(timeout)).toBe("unclear");
  });

  it("tells a converter that ran to its end from one that was killed or did not start", () => {
    const failed = { code: "extraction_failed", ...pdf, detail: "x" } as const;
    expect(causeOfFailure({ ...failed, retryable: false })).toBe("book_or_converter");
    expect(causeOfFailure({ ...failed, retryable: true })).toBe("unclear");
  });

  it.each<BookTextError>([
    { code: "write_unconfirmed", retryable: false, url },
    { code: "write_access_denied", retryable: false, url, reason: "read-only" },
    { code: "upload_too_large", retryable: false, url, reason: "too large" },
    { code: "invalid_query", retryable: false, url, query: "(", reason: "no" },
    { code: "fts_disabled", retryable: false, url, libraryId: "My_Books" },
  ])("is unclear for what only a search or a write gives: $code", (error) => {
    expect(causeOfFailure(error)).toBe("unclear");
  });
});
