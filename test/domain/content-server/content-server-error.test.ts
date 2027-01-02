import { describe, expect, it } from "vitest";
import {
  describeContentServerError,
  type ContentServerError,
} from "../../../src/domain/content-server/content-server-error.js";

const url = "http://calibre.example.com:8080";

describe("describeContentServerError", () => {
  it.each<[ContentServerError, string[]]>([
    [{ code: "unreachable", retryable: true, url }, [url, "unreachable", "CALIBRE_MCP_SERVER_URL"]],
    [{ code: "timeout", retryable: true, url, attempts: 3 }, [url, "3 attempts", "try again"]],
    [{ code: "login_required", retryable: false, url }, ["CALIBRE_MCP_USERNAME", "CALIBRE_MCP_PASSWORD"]],
    [{ code: "login_refused", retryable: false, url, username: "reader" }, ['"reader"', "refused"]],
    [
      { code: "login_refused", retryable: false, url, username: "reader", banned: true },
      ["too many failed", "ban_for", "CALIBRE_MCP_PASSWORD"],
    ],
    [
      { code: "write_access_denied", retryable: false, url, reason: "Forbidden: read-only user" },
      ["refused the write", "Forbidden: read-only user", "User accounts"],
    ],
    [
      { code: "upload_too_large", retryable: false, url, reason: "exceeds the maximum allowed bytes (524288000)" },
      ["too large", "524288000", "max_request_body_size"],
    ],
    [{ code: "write_unconfirmed", retryable: false, url, status: 500 }, ["HTTP 500", "may", "read", "before"]],
    [{ code: "write_unconfirmed", retryable: false, url }, ["no answer", "may", "read", "before"]],
    [{ code: "server_error", retryable: true, url, status: 503 }, ["HTTP 503", "try again"]],
    [{ code: "bad_response", retryable: false, url, status: 404 }, ["HTTP 404", "CALIBRE_MCP_SERVER_URL"]],
    [
      { code: "invalid_query", retryable: false, url, query: 'tags:"python', reason: "Unmatched quote" },
      [String.raw`"tags:\"python"`, "Unmatched quote", "quotes and parentheses"],
    ],
    [
      { code: "fts_disabled", retryable: false, url, libraryId: "My_Books" },
      ['"My_Books"', "FT button left of the search bar", "full text indexing", "calibre_find_books"],
    ],
  ])("tells the model the cause and the next step for %j", (error, parts) => {
    const message = describeContentServerError(error);
    for (const part of parts) expect(message.toLowerCase()).toContain(part.toLowerCase());
  });

  it("names the Format and the Book whose file is gone, and sends the human to Calibre, not to the URL (#960)", () => {
    const message = describeContentServerError({
      code: "format_file_missing",
      retryable: false,
      url,
      bookId: 3,
      format: "epub",
    });
    expect(message).toBe(
      "Calibre lists the EPUB of Book 3, but its file is not there. Ask the user to check the Library in Calibre, or read another Format (calibre_get_book lists them).",
    );
  });

  // #959: a file on its way is not a Calibre that is silent, and trying it again would end the same way.
  it("tells a download that was still receiving bytes from a Content Server that did not answer", () => {
    const message = describeContentServerError({
      code: "timeout",
      retryable: true,
      url,
      attempts: 1,
      stillReceiving: true,
    });
    for (const part of [url, "did not arrive in time", "large", "slow", "another Format", "calibre_get_book"]) {
      expect(message).toContain(part);
    }
    expect(message).not.toMatch(/did not answer|try again/i);
  });

  // The write may already be a Committed write: a blind retry could apply it twice.
  it("tells the model to check the Book, not to retry, after an Unconfirmed write", () => {
    const message = describeContentServerError({ code: "write_unconfirmed", retryable: false, url });
    expect(message).toContain("calibre_get_book");
    expect(message).not.toMatch(/try again/i);
  });

  it("does not name a user when an address is banned for too many failed logins", () => {
    const message = describeContentServerError({
      code: "login_refused",
      retryable: false,
      url,
      username: "reader",
      banned: true,
    });
    expect(message).not.toContain('"reader"');
  });

  // Only the human can turn full-text search on, so a retry from the model cannot help.
  it("does not tell the model to retry a Library with full-text search off", () => {
    const message = describeContentServerError({ code: "fts_disabled", retryable: false, url, libraryId: "My_Books" });
    expect(message).not.toMatch(/try again|retry/i);
  });
});
