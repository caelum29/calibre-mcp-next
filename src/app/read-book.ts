// Use-case: one window of a Book text (ADR-0004, ADR-0010), the Place it starts at and the Figures placed in it
// (ADR-0061), up to the end or to `until` (ADR-0059). A Cursor continues the window before it and is refused, never
// restarted at 0, when it is foreign, hand-made or older than the text. Domain + ports only.
import { numericBookRef } from "../domain/book/book-ref.js";
import { carriesFigures } from "../domain/figures/book-figures.js";
import { WINDOW_FIGURES_MS, windowFigures } from "../domain/figures/window-figures.js";
import { chunkText } from "../domain/reading/content-chunk.js";
import {
  WINDOW_CHARS_LIMIT,
  windowPlace,
  type BookWindow,
  type InvalidPosition,
  type InvalidReadCursor,
} from "../domain/reading/book-window.js";
import { calledBook } from "../domain/library/called-book.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { continueReadCursor, nextReadCursor, type ReadPosition } from "../domain/reading/read-cursor.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import type { BookText, BookTextError, BookTextSource } from "./ports/book-text.js";
import type { FigureInventorySource } from "./ports/figure-inventory.js";
import type { BookResolver } from "./ports/library-resolver.js";

export interface ReadBookPorts {
  libraries: BookResolver;
  texts: BookTextSource;
  inventories: FigureInventorySource;
}

export interface ReadBookRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  /** Numeric book id, or a uuid, bare or as `uuid:…`. */
  id: number | string;
  /** A Format to read; omitted = the cursor's, else BookTextSource's choice. */
  format?: string | undefined;
  cursor?: string | undefined;
  /** Where to start without a cursor; omitted = 0. */
  offset?: number | undefined;
  /** Where to stop, without a cursor: the read ends there, over as many windows as it takes. */
  until?: number | undefined;
  /** Longest window, in characters; omitted = the default, or the largest with an until. */
  maxChars?: number | undefined;
  /** The tool call's signal: cancelling the call stops its conversion (#151). */
  signal?: AbortSignal | undefined;
}

/** A refused Cursor names no Library, even after the Library is resolved (#120). */
export type ReadBookError =
  | BookTextError
  | LibraryNotFound
  | InvalidReadCursor
  | InvalidPosition
  | InLibrary<BookTextError | InvalidPosition>;

const TEXT_CHANGED = err<InvalidReadCursor>({ code: "invalid_cursor", reason: "text_changed" });

/** The window of the Book text the request names: from its cursor, its offset, or the start. */
export async function readBook(
  ports: ReadBookPorts,
  request: ReadBookRequest,
): Promise<Result<BookWindow, ReadBookError>> {
  const cursor = cursorOf(request);
  if (!cursor.ok) return cursor;
  const position = cursor.value;
  const called = await calledBook(ports.libraries, {
    library: request.library,
    id: request.id,
    boundTo: position,
    otherReason: "other_book",
  });
  if (!called.ok) return called;
  const { libraryId, bookId } = called.value;
  const format = position?.format ?? request.format;
  const book = inLibrary(libraryId, await ports.texts.bookText({ libraryId, bookId, format, signal: request.signal }));
  // a Cursor holds its own Format: one that left the Book is a changed text, not a Format the call got wrong
  if (!book.ok) return position && book.error.code === "format_not_found" ? TEXT_CHANGED : book;
  // A re-converted Book has another text: the old offset would point somewhere else in it.
  if (position && book.value.text.length !== position.textLength) {
    return TEXT_CHANGED;
  }
  const window = inLibrary(libraryId, windowOf({ libraryId, bookId, request, position }, book.value));
  if (!window.ok) return window;
  const read = { textFingerprint: book.value.textFingerprint, signal: request.signal };
  return ok(await withFigures(ports.inventories, window.value, read));
}

/**
 * The window with the Figures placed in it. Reading never fails for them: without an inventory that can be read, and
 * that is of the same text, the window names none and says that they were not read.
 */
async function withFigures(
  inventories: FigureInventorySource,
  window: BookWindow,
  { textFingerprint, signal }: { textFingerprint: string; signal: AbortSignal | undefined },
): Promise<BookWindow> {
  const { libraryId, bookId, format } = window;
  // such a Format has no inventory: nothing to ask for
  if (!carriesFigures(format)) return window;
  const found = await inventories.figures({ libraryId, bookId, format, signal, figuresMs: WINDOW_FIGURES_MS });
  // a file replaced between the two reads: the offsets point into another text
  if (!found.ok || !found.value.inventory || found.value.textFingerprint !== textFingerprint) {
    return { ...window, figuresUnread: true };
  }
  const figures = windowFigures(window, found.value.inventory.figures, window);
  return figures ? { ...window, figures } : window;
}

/** readBook bound to its ports: what the tool injects (ADR-0021). */
export type ReadBook = (request: ReadBookRequest) => Promise<Result<BookWindow, ReadBookError>>;

/** Binds readBook to its ports; the Slice module calls it through provideOverPorts. */
export const createReadBook =
  (ports: ReadBookPorts): ReadBook =>
  (request) =>
    readBook(ports, request);

/** DI token for {@link ReadBook}. */
export const READ_BOOK = Symbol("ReadBook");

/** Where a window is read: the Library chosen, the request, and the cursor's position if any. */
interface ReadAt {
  libraryId: string;
  bookId: number;
  request: ReadBookRequest;
  position: ReadPosition | undefined;
}

/** The window of `book` the request names, and the Cursor that continues it. */
function windowOf(
  { libraryId, bookId, request, position }: ReadAt,
  book: BookText,
): Result<BookWindow, InvalidPosition> {
  const { text, format } = book;
  const offset = position?.offset ?? request.offset ?? 0;
  if (offset < 0 || offset >= text.length) {
    return err({ code: "invalid_position", reason: "out_of_range", offset, totalChars: text.length });
  }
  const until = untilOf(position, request, text.length);
  // a read up to an offset takes the largest windows, so a section needs as few calls as it can
  const size = until === undefined ? WINDOW_CHARS_LIMIT.default : WINDOW_CHARS_LIMIT.max;
  // the text ends at `until` for this read: its last window is not trimmed to a sentence
  const window = chunkText(text.slice(0, until), { offset, maxChars: request.maxChars ?? size, sentenceAware: true });
  const shownFrom: ReadPosition = {
    libraryId,
    bookId,
    format,
    textLength: text.length,
    offset: window.start,
    until,
  };
  return ok({
    libraryId,
    bookId,
    format,
    start: window.start,
    end: window.end,
    totalChars: text.length,
    text: window.slice,
    ...windowPlace(book, window),
    nextCursor: nextReadCursor(shownFrom, window.end - window.start, text.length),
  });
}

/** Where this read stops short of the text's end: the cursor's until, else the request's; none without one. */
function untilOf(position: ReadPosition | undefined, request: ReadBookRequest, length: number): number | undefined {
  if (position) return position.until;
  // an until past the end reads to the end
  return request.until === undefined ? undefined : Math.min(request.until, length);
}

/** The request's cursor, when the call continues its text; without one, an until that reads nothing is refused. */
function cursorOf(request: ReadBookRequest): Result<ReadPosition | undefined, InvalidReadCursor | InvalidPosition> {
  const { cursor, offset, until } = request;
  if (cursor === undefined) {
    const from = offset ?? 0;
    return until === undefined || until > from
      ? ok(undefined)
      : err({ code: "invalid_position", reason: "until_not_after_offset", offset: from, until });
  }
  // Stays here: two places to start is the request's form, not a value the Cursor holds.
  if (offset !== undefined) {
    return err({ code: "invalid_position", reason: "cursor_and_offset" });
  }
  return continueReadCursor(cursor, { bookId: numericBookRef(request.id), format: request.format });
}
