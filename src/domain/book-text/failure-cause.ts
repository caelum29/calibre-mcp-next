// What a failure to read a Book text is about (ADR-0063), one row for every code. `retryable` does not answer that: it
// says whether the same call may work again, and a refused login is as final as a damaged file. Pure.
import type { BookNotFound } from "../book/book-details.js";
import type { AskedFormatNotFound } from "./extract-format.js";
import type { ExtractionError } from "./extraction-error.js";
import type { ContentServerError } from "../content-server/content-server-error.js";

/** Every way getting a Book text can fail, each a value with its ErrorCode. */
export type BookTextError = ContentServerError | BookNotFound | ExtractionError | AskedFormatNotFound;

/**
 * What a failure is about. `book_or_converter`: a converter that ran to its end and failed, so another version of it
 * may read the same file. `unclear`: the Content Server, this computer or the Book, and nothing tells which.
 */
export type FailureCause = "content_server" | "book" | "converter" | "book_or_converter" | "limit" | "call" | "unclear";

/** The codes with two causes: a fact the error carries tells which. */
type TwoCauses = "timeout" | "extraction_failed";

// Exhaustive, so a new code does not compile until it has its cause.
const CAUSE: Record<Exclude<BookTextError["code"], TwoCauses>, FailureCause> = {
  unreachable: "content_server",
  login_required: "content_server",
  login_refused: "content_server",
  calibre_too_old: "content_server",
  // one Book's broken record and a broken server or proxy answer alike
  server_error: "unclear",
  bad_response: "unclear",
  format_file_missing: "book",
  no_text_layer: "book",
  file_encrypted: "book",
  file_corrupted: "book",
  no_extractable_format: "book",
  // the Book left the Library, so an Index drops its rows and remembers no failure
  book_not_found: "book",
  converter_missing: "converter",
  conversion_timeout: "limit",
  conversion_aborted: "call",
  // the call named a Format the Book does not have
  format_not_found: "call",
  // given only by a search or a write, so a read of a Book text never meets them
  write_unconfirmed: "unclear",
  write_access_denied: "unclear",
  upload_too_large: "unclear",
  invalid_query: "unclear",
  fts_disabled: "unclear",
};

/** What this failure is about. */
export function causeOfFailure(error: BookTextError): FailureCause {
  switch (error.code) {
    case "timeout":
      return error.stillReceiving ? "limit" : "unclear";
    case "extraction_failed":
      // for this code the flag is the fact itself: it is set only when the converter was killed or did not start
      return error.retryable ? "unclear" : "book_or_converter";
    default:
      return CAUSE[error.code];
  }
}
