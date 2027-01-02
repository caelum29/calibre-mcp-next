// The BookTextSource port: a port over other ports, implemented by the use-case in app/book-text.ts
// and bound in CalibreCoreModule (ADR-0019), so its file takes that name rather than an adapter group's.
import type { BookTextError } from "../../domain/book-text/failure-cause.js";
import type { MadeFrom } from "../../domain/book-text/format-stamp.js";
import type { BookTextRead } from "../../domain/book-text/read-limits.js";
import type { TextIdentity } from "../../domain/book-text/text-identity.js";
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

// the cause table of ADR-0063 has a row for each of its codes, so the union lives beside it
export type { BookTextError } from "../../domain/book-text/failure-cause.js";

/**
 * The Book text every Read use-case that reads inside a Book shares (ADR-0019): read, outline and
 * search inside a Book depend on this port, never on each other.
 */
export interface BookTextSource {
  bookText(request: BookTextRequest): Promise<Result<BookText, BookTextError>>;
}

/** DI token for {@link BookTextSource}. */
export const BOOK_TEXT_SOURCE = Symbol("BookTextSource");
