// Use-case: one window of a Book text (ADR-0004 text, ADR-0010 budget), with the Place it starts at,
// read on to the end of the text or up to `until` (ADR-0059). The text comes from the BookTextSource
// port; a Cursor continues the window before it and is refused, never restarted at 0, when it is
// foreign, hand-made or older than the text. Domain + ports only.
import { numericBookRef } from "../domain/book/book-ref.js";
import { chunkText } from "../domain/reading/content-chunk.js";
import {
  WINDOW_CHARS_LIMIT,
  windowPlace,
  type BookWindow,
  type InvalidPosition,
  type InvalidReadCursor,
} from "../domain/reading/book-window.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { continueReadCursor, nextReadCursor, type ReadPosition } from "../domain/reading/read-cursor.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import type { BookText, BookTextError, BookTextSource } from "./ports/book-text.js";
import type { BookResolver } from "./ports/library-resolver.js";

export interface ReadBookPorts {
  libraries: BookResolver;
  texts: BookTextSource;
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

const refuse = (reason: Exclude<InvalidReadCursor["reason"], "unreadable" | "other_tool">) =>
  err<InvalidReadCursor>({ code: "invalid_cursor", reason });

/** The window of the Book text the request names: from its cursor, its offset, or the start. */
export async function readBook(
  ports: ReadBookPorts,
  request: ReadBookRequest,
): Promise<Result<BookWindow, ReadBookError>> {
  const cursor = cursorOf(request);
  if (!cursor.ok) return cursor;
  const position = cursor.value;
  const library = await ports.libraries.resolve({
    requested: request.library,
    boundLibraryId: position?.libraryId,
    purpose: "read",
  });
  // The LibraryResolver answers in its own terms; a Cursor bound elsewhere names another Book here.
  if (!library.ok) return library.error.code === "bound_to_other_library" ? refuse("other_book") : err(library.error);
  const libraryId = library.value;
  const found = inLibrary(libraryId, await ports.libraries.bookId(libraryId, request.id));
  if (!found.ok) return found;
  const bookId = found.value;
  // a uuid names its Book only now, so its Cursor is checked here
  if (position && position.bookId !== bookId) return refuse("other_book");
  const format = position?.format ?? request.format;
  const book = inLibrary(libraryId, await ports.texts.bookText({ libraryId, bookId, format, signal: request.signal }));
  if (!book.ok) return book;
  // A re-converted Book has another text: the old offset would point somewhere else in it.
  if (position && (book.value.format !== position.format || book.value.text.length !== position.textLength)) {
    return refuse("text_changed");
  }
  return inLibrary(libraryId, windowOf({ libraryId, bookId, request, position }, book.value));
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

/** The request's cursor, when the call continues its text; none without one. */
function cursorOf(request: ReadBookRequest): Result<ReadPosition | undefined, InvalidReadCursor | InvalidPosition> {
  // Stays here: which parameters go together is the request's form, not a value the Cursor holds.
  const refused = refusedForm(request);
  if (refused) return err(refused);
  if (request.cursor === undefined) return ok(undefined);
  return continueReadCursor(request.cursor, { bookId: numericBookRef(request.id), format: request.format });
}

/** Why the request names its place twice or leaves nothing to read; undefined when it does neither. */
function refusedForm({ cursor, offset, until, maxChars }: ReadBookRequest): InvalidPosition | undefined {
  const code = "invalid_position";
  if (cursor !== undefined) {
    if (offset !== undefined) return { code, reason: "cursor_and_offset" };
    return until === undefined ? undefined : { code, reason: "cursor_and_until" };
  }
  if (until === undefined) return undefined;
  if (maxChars !== undefined) return { code, reason: "until_and_max_chars" };
  const from = offset ?? 0;
  return until > from ? undefined : { code, reason: "until_not_after_offset", offset: from, until };
}
