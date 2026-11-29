// The failures several tools can return, and the one place that turns them into the model's
// message: a tool's own switch keeps only its own codes and hands every other code here (#118),
// so a new shared code is described once. It adds no wording: each family keeps its describer.
import type { BookNotFound } from "../book/book-details.js";
import type { ExtractionError } from "../book-text/extraction-error.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import type { LibraryNotFound } from "../library/library-choice.js";

/** A failure more than one tool returns. A tool-only code (`invalid_cursor`, …) is not one. */
export type SharedError = LibraryNotFound | BookNotFound | ExtractionError | ContentServerError;

/** What the model reads for a shared failure: the cause and the next step. */
export function describeSharedError(error: SharedError): string {
  throw new Error(`not implemented: describeSharedError(${error.code})`);
}
