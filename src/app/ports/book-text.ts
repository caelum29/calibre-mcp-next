// The BookTextSource port: a port over other ports, implemented by the use-case in app/book-text.ts
// and bound in CalibreCoreModule (ADR-0019), so its file takes that name rather than an adapter group's.
import type { BookNotFound } from "../../domain/book/book-details.js";
import type { AskedFormatNotFound } from "../../domain/book-text/extract-format.js";
import type { ExtractionError } from "../../domain/book-text/extraction-error.js";
import type { MadeFrom } from "../../domain/book-text/format-stamp.js";
import type { BookTextRead } from "../../domain/book-text/read-limits.js";
import type { TextIdentity } from "../../domain/book-text/text-identity.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { Result } from "../../domain/kernel/result.js";
import type { OutlineSources } from "../../domain/outline/outline-sources.js";

/** Which Book text to get: a Library ID (already chosen), a book id, a Format. */
export interface BookTextRequest {
  libraryId: string;
  bookId: number;
  /** The Format to read, refused when the Book lacks it; omitted or blank = the usual preference order decides. */
  format?: string | undefined;
  /** The kind of read, which sets its time limit (ADR-0063); omitted = a tool call's. */
  read?: BookTextRead | undefined;
  /** The tool call's signal: a cancelled call stops its own download or conversion and caches nothing (#151, #959). */
  signal?: AbortSignal | undefined;
}

/** The Book text of one Format, normalised, with the Outline sources its file carries (ADR-0023). */
export interface BookText extends TextIdentity {
  /** Lower case. */
  format: string;
  text: string;
  /** `{}` for a Format other than PDF or EPUB, or when its file had none that could be read. */
  outlineSources: OutlineSources;
  /** What the text was made from: the Format stamp, or the Book's `last_modified` for a Format without one. */
  madeFrom: MadeFrom;
}

/** Every way getting a Book text can fail, each a value with its ErrorCode. */
export type BookTextError = ContentServerError | BookNotFound | ExtractionError | AskedFormatNotFound;

/**
 * The Book text every Read use-case that reads inside a Book shares (ADR-0019): read, outline and
 * search inside a Book depend on this port, never on each other.
 */
export interface BookTextSource {
  bookText(request: BookTextRequest): Promise<Result<BookText, BookTextError>>;
}

/** DI token for {@link BookTextSource}. */
export const BOOK_TEXT_SOURCE = Symbol("BookTextSource");
