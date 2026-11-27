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

  // Only the human can turn full-text search on, so a retry from the model cannot help.
  it("does not tell the model to retry a Library with full-text search off", () => {
    const message = describeContentServerError({ code: "fts_disabled", retryable: false, url, libraryId: "My_Books" });
    expect(message).not.toMatch(/try again|retry/i);
  });
});
