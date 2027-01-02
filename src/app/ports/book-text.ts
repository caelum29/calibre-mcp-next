// The BookTextSource port: a port over other ports, implemented by the use-case in app/book-text.ts
// and bound in CalibreCoreModule (ADR-0019), so its file takes that name rather than an adapter group's.
import type { BookNotFound } from "../../domain/book/book-details.js";
import type { ConverterLabel } from "../../domain/book-text/converter-label.js";
import type { ExtractionError } from "../../domain/book-text/extraction-error.js";
import type { ContentServerError } from "../../domain/content-server/content-server-error.js";
import type { Result } from "../../domain/kernel/result.js";
import type { OutlineSources } from "../../domain/outline/outline-sources.js";

/** Which Book text to get: a Library ID (already chosen), a book id, a Format to prefer. */
export interface BookTextRequest {
  libraryId: string;
  bookId: number;
  /** A Format to prefer; when the Book lacks it, the usual preference order decides. */
  format?: string | undefined;
  /** The tool call's signal: a cancelled call stops its own conversion and caches nothing (#151). */
  signal?: AbortSignal | undefined;
}

/** The Book text of one Format, normalised, with the Outline sources its file carries (ADR-0023). */
export interface BookText {
  /** Lower case. */
  format: string;
  text: string;
  /** `{}` for a Format other than PDF or EPUB, or when its file had none that could be read. */
  outlineSources: OutlineSources;
  /** SHA-256 of `text`: the same fingerprint is the same text, so the same offsets (ADR-0070). */
  textFingerprint: string;
  /** The rules the text was made under: another one means the server would make another text. */
  textRulesVersion: number;
  converter: ConverterLabel;
  /** The binary's version, a record only; `unknown` when it gave none, undefined for a `raw` text. */
  converterVersion?: string | undefined;
  /** The Book's `last_modified` the text was made from. */
  lastModified: string;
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
