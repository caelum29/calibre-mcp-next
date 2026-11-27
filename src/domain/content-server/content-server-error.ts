// Why a Content Server call failed, as a value (ADR-0016). Each variant carries the facts the
// message needs and says whether trying again can help: only timeouts, connection errors and 5xx
// are retryable. Tools turn this into a message in one place per error union.
import type { ErrorCode } from "../kernel/error-codes.js";

type Code<C extends ErrorCode> = C;

export type ContentServerError =
  | { code: Code<"login_required">; retryable: false; url: string }
  | { code: Code<"login_refused">; retryable: false; url: string; username: string }
  | { code: Code<"timeout">; retryable: true; url: string; attempts: number }
  | { code: Code<"unreachable">; retryable: true; url: string }
  | { code: Code<"server_error">; retryable: true; url: string; status: number }
  | { code: Code<"bad_response">; retryable: false; url: string; status: number }
  /** `reason` is Calibre's own explanation, shortened. */
  | { code: Code<"invalid_query">; retryable: false; url: string; query: string; reason: string }
  /** Calibre answers HTTP 428 to full-text search in a Library that has it turned off. */
  | { code: Code<"fts_disabled">; retryable: false; url: string; libraryId: string };

/** What the model reads when a Content Server call failed: the cause and the next step. */
export function describeContentServerError(error: ContentServerError): string {
  switch (error.code) {
    case "unreachable":
      return `The Content Server at ${error.url} is unreachable. Start Calibre (or calibre-server), check that CALIBRE_MCP_SERVER_URL points at it, then try again.`;
    case "timeout":
      return `The Content Server at ${error.url} did not answer in time (${error.attempts} attempts). Calibre may be busy; try again in a moment.`;
    case "login_required":
      return `The Content Server at ${error.url} asks for a login and none is set. Set CALIBRE_MCP_USERNAME and CALIBRE_MCP_PASSWORD.`;
    case "login_refused":
      return `The Content Server at ${error.url} refused the login for user "${error.username}". Check CALIBRE_MCP_USERNAME and CALIBRE_MCP_PASSWORD.`;
    case "server_error":
      return `The Content Server at ${error.url} answered HTTP ${error.status}. Try again in a moment.`;
    case "bad_response":
      return `The Content Server at ${error.url} answered something unexpected (HTTP ${error.status}). Check that CALIBRE_MCP_SERVER_URL points at a Calibre Content Server.`;
    case "fts_disabled":
      // Only the human can turn it on, so the message names the steps and no retry.
      return `Calibre full-text search is off for Library "${error.libraryId}". Ask the user to enable it in Calibre: click the FT button left of the search bar, turn on full text indexing, and let it finish (on a large library that can take hours; Calibre stays usable meanwhile). To find Books by title, author or tag now, use calibre_find_books.`;
    case "invalid_query":
      return `Calibre could not parse the search expression ${JSON.stringify(error.query)}: ${error.reason}. Check its quotes and parentheses, and write fields as field:value (tags:"python" and rating:>=4).`;
  }
}
