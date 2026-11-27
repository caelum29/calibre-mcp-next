// The BookTextSource port: a port over other ports, implemented by the use-case in app/book-text.ts
// and bound in CalibreCoreModule (ADR-0019), so its file takes that name rather than an adapter group's.
import type { BookNotFound } from "../../domain/book/book-details.js";
import type { ExtractionError } from "../../domain/book-text/extraction-error.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { Result } from "../../domain/kernel/result.js";
import type { CachedText } from "./storage.js";

/** Which Book text to get: a Library ID (already chosen), a book id, a Format to prefer. */
export interface BookTextRequest {
  libraryId: string;
  bookId: number;
  /** A Format to prefer; when the Book lacks it, the usual preference order decides. */
  format?: string | undefined;
}

/** The Book text of one Format, normalised, with its Offset map back to the converter's output. */
export interface BookText extends CachedText {
  /** True when it came from the cache, not from a conversion. */
  cached: boolean;
}

/** Every way getting a Book text can fail, each a value with its ErrorCode. */
export type BookTextError = ContentServerError | BookNotFound | ExtractionError;

/**
 * The Book text every Read use-case that reads inside a Book shares (ADR-0019): read, outline and
 * search inside a Book depend on this port, never on each other.
 */
export interface BookTextSource {
  bookText(request: BookTextRequest): Promise<Result<BookText, BookTextError>>;
}

/** DI token for {@link BookTextSource}. */
export const BOOK_TEXT_SOURCE = Symbol("BookTextSource");
