// Use-case: the Figures of one Book, a page at a time, each with its Handle and its Place, narrowed to a part of the
// Book text on request. A Cursor continues the page before it and is refused, never restarted, when it belongs to
// another list or the Book text changed. Domain + ports only.
import { numericBookRef } from "../domain/book/book-ref.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { carriesFigures, type BookFigures } from "../domain/figures/book-figures.js";
import { continueFigureCursor, nextFigureCursor, type FigurePosition } from "../domain/figures/figure-cursor.js";
import {
  figuresInRange,
  listedFigure,
  pageOfFigures,
  type FigureList,
  type InvalidFigureCursor,
} from "../domain/figures/figure-list.js";
import type { NoFigureFormat } from "../domain/figures/figure-errors.js";
import { givenText } from "../domain/kernel/cursor.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { calledBook } from "../domain/library/called-book.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { bookPlaces, type BookPlaces } from "../domain/outline/place.js";
import type { BookTextError, BookTextRequest, BookTextSource } from "./ports/book-text.js";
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

const TEXT_CHANGED = err<InvalidFigureCursor>({ code: "invalid_cursor", reason: "text_changed" });

/** A page of at most `limit` Figures of the Book, in document order, with how many there are in all. */
export async function listFigures(
  ports: ListFiguresPorts,
  request: ListFiguresRequest,
): Promise<Result<FigureList, ListFiguresError>> {
  const asked = askedList(request);
  if (!asked.ok) return asked;
  const { position, format } = asked.value;
  const called = await calledBook(ports.libraries, {
    library: request.library,
    id: request.id,
    boundTo: position,
    otherReason: "other_list",
  });
  if (!called.ok) return called;
  const { libraryId, bookId } = called.value;
  const book = await figuresOf(ports, { libraryId, bookId, format, signal: request.signal });
  if (!book.ok) {
    // a Cursor holds its own Format: one that left the Book is a changed text, not a Format the call got wrong
    if (position && book.error.code === "format_not_found") return TEXT_CHANGED;
    return inLibrary(libraryId, err(figuresError(book.error)));
  }
  if (!book.value) return noFiguresIn(format);
  const { textFingerprint } = book.value;
  // in another text the cursor's index would name another Figure
  if (position && position.textFingerprint !== textFingerprint) return TEXT_CHANGED;
  const { start, end } = request;
  const first = { libraryId, bookId, format, range: { start, end }, textFingerprint, next: 0 };
  return pageFrom(position ?? first, book.value, request.limit);
}

/** The position of the request's cursor, if any, and the Format to list; refused when that Format has no Figures. */
function askedList(
  request: ListFiguresRequest,
): Result<{ position: FigurePosition | undefined; format: string }, InvalidFigureCursor | NoFigureFormat> {
  const { cursor: token, id, start, end } = request;
  const named = givenText(request.format);
  const repeated = { bookId: numericBookRef(id), format: named, start, end };
  const cursor = token === undefined ? ok(undefined) : continueFigureCursor(token, repeated);
  if (!cursor.ok) return cursor;
  // an omitted Format is the PDF, also of a Book whose text is best read from another one
  const format = cursor.value?.format ?? named?.toLowerCase() ?? "pdf";
  // such a Format needs no Book text: refuse it before a possible conversion
  return carriesFigures(format) ? ok({ position: cursor.value, format }) : noFiguresIn(named ?? format);
}

/** A Book text error in the terms of this list, where the Format the Book lacks is the one with Figures. */
function figuresError(error: BookTextError): FiguresError {
  if (error.code !== "format_not_found") return error;
  return { code: "format_not_found", reason: "book_without_pdf", bookId: error.bookId, formats: error.formats };
}

const noFiguresIn = (format: string) =>
  err<NoFigureFormat>({ code: "format_not_found", reason: "format_without_figures", format });

/** The Figures of one Format, and what the Place of each is found from. */
interface PlacedFigures {
  inventory: BookFigures;
  textFingerprint: string;
  places: BookPlaces | undefined;
}

/** The Figures of the Book's `format` and the Places of its text, both from the cache after the first read. */
async function figuresOf(
  { inventories, texts }: ListFiguresPorts,
  request: BookTextRequest & { format: string },
): Promise<Result<PlacedFigures | undefined, BookTextError>> {
  const found = await inventories.figures(request);
  if (!found.ok) return found;
  const { inventory, textFingerprint } = found.value;
  if (!inventory) return ok(undefined);
  const text = await texts.bookText(request);
  if (!text.ok) return text;
  // the file was replaced between the two reads: the offsets point into the text before it
  const sameText = text.value.textFingerprint === textFingerprint;
  return ok({ inventory, textFingerprint, places: sameText ? bookPlaces(text.value) : undefined });
}

/** The page of the list that starts at `position`, and the Cursor that continues it. */
function pageFrom(
  position: FigurePosition,
  { inventory, places }: PlacedFigures,
  limit: number,
): Result<FigureList, InvalidFigureCursor> {
  const { libraryId, bookId, format, range, next } = position;
  const { inRange, withoutPlace } = figuresInRange(inventory.figures, range);
  const total = inRange.length;
  // every issued cursor names a Figure: none there means other Figures were found in the same text since
  if (next > 0 && next >= total) return TEXT_CHANGED;
  const rest = inRange.slice(next, next + limit).map((figure) => listedFigure(position, figure, places));
  const figures = pageOfFigures(rest);
  return ok({
    libraryId,
    bookId,
    format,
    range,
    total,
    withoutPlace,
    uncaptioned: inventory.uncaptioned,
    first: figures.length === 0 ? 0 : next + 1,
    figures,
    nextCursor: nextFigureCursor(position, figures.length, total),
  });
}

/** listFigures bound to its ports: what the tool injects (ADR-0021). */
export type ListFigures = (request: ListFiguresRequest) => Promise<Result<FigureList, ListFiguresError>>;

/** Binds listFigures to its ports; the Slice module calls it through provideOverPorts. */
export const createListFigures =
  (ports: ListFiguresPorts): ListFigures =>
  (request) =>
    listFigures(ports, request);

/** DI token for {@link ListFigures}. */
export const LIST_FIGURES = Symbol("ListFigures");
