// Use-case: the Figures of one Book, a page at a time, with their sections and pages. Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { FigureList, InvalidFigureCursor, NoFigureFormat } from "../domain/figures/figure-list.js";
import type { Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { BookTextError, BookTextSource } from "./ports/book-text.js";
import type { FigureInventorySource } from "./ports/figure-inventory.js";
import type { BookResolver } from "./ports/library-resolver.js";

export interface ListFiguresPorts {
  libraries: BookResolver;
  texts: BookTextSource;
  inventories: FigureInventorySource;
}

export interface ListFiguresRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  /** Numeric book id, or a uuid, bare or as `uuid:…`. */
  id: number | string;
  /** Omitted or blank = the PDF, the one Format with Figures. */
  format?: string | undefined;
  /** Only Figures at this offset of the Book text or after it; omitted = the cursor's. */
  start?: number | undefined;
  /** Only Figures before this offset; omitted = the cursor's. */
  end?: number | undefined;
  /** Most Figures on a page; the result budget may end it earlier. */
  limit: number;
  /** The nextCursor of the page before; omitted = the first page. */
  cursor?: string | undefined;
  /** The tool call's signal: cancelling the call stops its conversion (#151). */
  signal?: AbortSignal | undefined;
}

/** What can fail once the Library is chosen. */
type FiguresError = Exclude<BookTextError, { code: "format_not_found" }> | NoFigureFormat;

/** A refused Cursor names no Library, even after the Library is resolved (#120). */
export type ListFiguresError =
  | ContentServerError
  | LibraryNotFound
  | InvalidFigureCursor
  | NoFigureFormat
  | InLibrary<FiguresError>;

/** A page of at most `limit` Figures of the Book, in document order, with how many there are in all. */
export function listFigures(
  ports: ListFiguresPorts,
  request: ListFiguresRequest,
): Promise<Result<FigureList, ListFiguresError>> {
  return Promise.reject(new Error(`not implemented: ${Object.keys(ports).join()} ${request.id}`));
}
