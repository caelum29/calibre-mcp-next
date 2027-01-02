// The failures several tools can return, and the one place that turns them into the model's
// message: a tool's own switch keeps only its own codes and hands every other code here (#118),
// so a new shared code is described once. It adds no wording: each family keeps its describer.
import { describeBookNotFound, type BookNotFound } from "../book/book-details.js";
import { describeAskedFormatNotFound, type AskedFormatNotFound } from "../book-text/extract-format.js";
import { describeExtractionError, isExtractionError, type ExtractionError } from "../book-text/extraction-error.js";
import { describeContentServerError, type ContentServerError } from "../content-server/content-server-error.js";
import { describeLibraryNotFound, type LibraryNotFound } from "../library/library-choice.js";

/** A failure more than one tool returns. A tool-only code (`invalid_cursor`, …) is not one. */
export type SharedError = LibraryNotFound | BookNotFound | AskedFormatNotFound | ExtractionError | ContentServerError;

/** What the model reads for a shared failure: the cause and the next step. */
export function describeSharedError(error: SharedError): string {
  switch (error.code) {
    case "library_not_found":
      return describeLibraryNotFound(error);
    case "book_not_found":
      return describeBookNotFound(error);
    case "format_not_found":
      return describeAskedFormatNotFound(error);
    default:
      return isExtractionError(error) ? describeExtractionError(error) : describeContentServerError(error);
  }
}
