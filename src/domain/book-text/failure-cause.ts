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

/** What this failure is about. */
export function causeOfFailure(_error: BookTextError): FailureCause {
  throw new Error("not implemented");
}
