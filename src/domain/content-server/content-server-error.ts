// Why a Content Server call failed, as a value (ADR-0016). Each variant carries the facts its message
// needs and says whether trying again can help: only a read's timeout, connection error or 5xx is
// retryable, as a write is sent once (ADR-0025). Tools turn this into a message in one place.
import type { ErrorCode } from "../kernel/error-codes.js";
import { describeUnknownNamedSearch, type UnknownNamedSearch } from "../library/named-searches.js";

type Code<C extends ErrorCode> = C;

export type ContentServerError =
  | { code: Code<"login_required">; retryable: false; url: string }
  /** `banned`: Calibre refuses this address after too many failed logins (its `ban_for` option). */
  | { code: Code<"login_refused">; retryable: false; url: string; username: string; banned?: true }
  /** `stillReceiving`: a Format download whose bytes were still coming when its total ran out (ADR-0063). */
  | { code: Code<"timeout">; retryable: true; url: string; attempts: number; stillReceiving?: true }
  | { code: Code<"unreachable">; retryable: true; url: string }
  | { code: Code<"server_error">; retryable: true; url: string; status: number }
  /** Calibre ran the command and refused or failed it (`/cdb/cmd`); `reason` is its own message, shortened. */
  | { code: Code<"server_error">; retryable: false; url: string; status: number; reason: string }
  /** Calibre has no such command: it came with version `needed`. */
  | { code: Code<"calibre_too_old">; retryable: false; url: string; needed: string }
  | { code: Code<"bad_response">; retryable: false; url: string; status: number }
  /** Calibre lists the Format of the Book, but its file is not there (ADR-0063). */
  | { code: Code<"format_file_missing">; retryable: false; url: string; bookId: number; format: string }
  /** A write sent with no answer back (no `status`) or answered 5xx: it may be a Committed write. */
  | { code: Code<"write_unconfirmed">; retryable: false; url: string; status?: number }
  /** `reason` is Calibre's own refusal text, shortened. */
  | { code: Code<"write_access_denied">; retryable: false; url: string; reason: string }
  /** `reason` is Calibre's own text, which names its limit in bytes. */
  | { code: Code<"upload_too_large">; retryable: false; url: string; reason: string }
  /**
   * `reason` is Calibre's own explanation, shortened. `template`: a template search, refused
   * before it was sent (#172), so the fix is a field search, not the quotes. `sort`: Calibre refused
   * the search's Sort, not its expression (#392): it names a Field Calibre cannot sort by.
   * `unknownName`: the expression names a Saved search or Virtual library the Library lacks (#498).
   */
  | {
      code: Code<"invalid_query">;
      retryable: false;
      url: string;
      query: string;
      reason: string;
      template?: true;
      sort?: string;
      unknownName?: UnknownNamedSearch;
    }
  /** Calibre answers HTTP 428 to full-text search in a Library that has it turned off. */
  | { code: Code<"fts_disabled">; retryable: false; url: string; libraryId: string };

/** A template search refused before it reached Calibre (#172), whatever the Calibre version. */
export function templateSearchRefused(url: string, query: string): ContentServerError {
  return {
    code: "invalid_query",
    retryable: false,
    url,
    query,
    reason: "template searches are not allowed",
    template: true,
  };
}

/**
 * An expression Calibre (up to 9.21) answered with a bare 5xx while the Library itself answers: Calibre gives no
 * reason, so `unknownName` is the one the server found itself (#498), when it found one.
 */
export function unparsedSearch(
  url: string,
  query: string,
  { status, unknownName }: { status: number; unknownName: UnknownNamedSearch | undefined },
): ContentServerError {
  return {
    code: "invalid_query",
    retryable: false,
    url,
    query,
    reason: `it answered HTTP ${status} with no reason, as it does for an expression it cannot parse; an unclosed parenthesis is the usual cause`,
    ...(unknownName && { unknownName }),
  };
}

/** A search whose Sort Calibre refused (#392): a Field in it Calibre cannot sort by. */
export function unknownSortField(url: string, query: string, sort: string): ContentServerError {
  return {
    code: "invalid_query",
    retryable: false,
    url,
    query,
    reason: `${sort} names a Field Calibre cannot sort by`,
    sort,
  };
}

// Read only for a failed Library list (#870): false where it got no answer. Exhaustive, so a new
// code does not compile until it is placed.
const ANSWERED: Record<ContentServerError["code"], boolean> = {
  unreachable: false,
  timeout: false,
  login_required: true,
  login_refused: true,
  server_error: true,
  bad_response: true,
  format_file_missing: true,
  calibre_too_old: true,
  write_unconfirmed: true,
  write_access_denied: true,
  upload_too_large: true,
  invalid_query: true,
  fts_disabled: true,
};

/** Whether the Content Server answered the failed Library list: a refusal is an answer, silence is not. */
export const serverAnswered = (error: ContentServerError): boolean => ANSWERED[error.code];

/** What the model reads when a Content Server call failed: the cause and the next step. */
export function describeContentServerError(error: ContentServerError): string {
  switch (error.code) {
    case "unreachable":
      return `The Content Server at ${error.url} is unreachable. Start Calibre (or calibre-server), check that CALIBRE_MCP_SERVER_URL points at it, then try again.`;
    case "timeout":
      return describeTimeout(error);
    case "login_required":
      return `The Content Server at ${error.url} asks for a login and none is set. Set CALIBRE_MCP_USERNAME and CALIBRE_MCP_PASSWORD.`;
    case "login_refused":
      return describeLoginRefused(error);
    case "server_error":
      return describeServerError(error);
    case "calibre_too_old":
      return `The Calibre at ${error.url} is too old for this call: it needs Calibre ${error.needed} or newer. Ask the user to update Calibre.`;
    case "bad_response":
      return `The Content Server at ${error.url} answered something unexpected (HTTP ${error.status}). Check that CALIBRE_MCP_SERVER_URL points at a Calibre Content Server.`;
    case "format_file_missing":
      // Calibre itself is fine: the file is missing from its Library, which only the human can repair
      return `Calibre lists the ${error.format.toUpperCase()} of Book ${error.bookId}, but its file is not there. Ask the user to check the Library in Calibre, or read another Format (calibre_get_book lists them).`;
    case "write_unconfirmed":
      // The write may already be applied, so the next step is a read, never a blind repeat.
      return `The Content Server at ${error.url} ${error.status === undefined ? "sent no answer to the write" : `answered the write with HTTP ${error.status}`}, so it may or may not have been applied. Check the Book with a read (calibre_get_book) before calling again.`;
    case "write_access_denied":
      return `The Content Server at ${error.url} refused the write: ${error.reason}. Only the user can grant write access, in Calibre: Preferences > Sharing over the net > User accounts.`;
    case "upload_too_large":
      return `The Content Server at ${error.url} refused the upload as too large: ${error.reason}. Ask the user to raise Calibre's max_request_body_size option, or add a smaller file.`;
    case "fts_disabled":
      // Only the human can turn it on, so the message names the steps and no retry.
      return `Calibre full-text search is off for Library "${error.libraryId}". Ask the user to enable it in Calibre: click the FT button left of the search bar, turn on full text indexing, and let it finish (on a large library that can take hours; Calibre stays usable meanwhile). To find Books by title, author or tag now, use calibre_find_books.`;
    case "invalid_query":
      return describeInvalidQuery(error);
  }
}

function describeTimeout({ url, attempts, stillReceiving }: Extract<ContentServerError, { code: "timeout" }>): string {
  // a file on its way is no silent Calibre: the same file would end the same way
  return stillReceiving
    ? `The file did not arrive in time from the Content Server at ${url}: it is large or the connection is slow. Try another Format of the Book (calibre_get_book lists them).`
    : `The Content Server at ${url} did not answer in time (${attempts} attempts). Calibre may be busy; try again in a moment.`;
}

function describeServerError(error: Extract<ContentServerError, { code: "server_error" }>): string {
  if (!error.retryable) return `Calibre at ${error.url} refused the change: ${error.reason}`;
  return `The Content Server at ${error.url} answered HTTP ${error.status}. Try again in a moment.`;
}

function describeInvalidQuery(error: Extract<ContentServerError, { code: "invalid_query" }>): string {
  // A template search is refused on purpose (#172): quotes and parentheses are not the fix.
  if (error.template) {
    return `The search expression ${JSON.stringify(error.query)} holds a template search (template:), and template searches are not allowed: a template can run code inside Calibre. Search by field instead, as field:value: tags:"python", title:"dune", authors:"herbert", joined with and, or, not.`;
  }
  // The name is what is wrong, so the usual parenthesis guess would send the model the wrong way (#498).
  if (error.unknownName) {
    return `Calibre could not parse the search expression ${JSON.stringify(error.query)}: ${describeUnknownNamedSearch(error.unknownName)}`;
  }
  return `Calibre could not parse the search expression ${JSON.stringify(error.query)}: ${error.reason}. Check its quotes and parentheses, and write fields as field:value (tags:"python" and rating:>=4).`;
}

function describeLoginRefused(error: Extract<ContentServerError, { code: "login_refused" }>): string {
  if (error.banned) {
    return `The Content Server at ${error.url} refuses this address after too many failed logins. Check CALIBRE_MCP_USERNAME and CALIBRE_MCP_PASSWORD; Calibre lifts the ban after the minutes its ban_for option sets.`;
  }
  return `The Content Server at ${error.url} refused the login for user "${error.username}". Check CALIBRE_MCP_USERNAME and CALIBRE_MCP_PASSWORD.`;
}
