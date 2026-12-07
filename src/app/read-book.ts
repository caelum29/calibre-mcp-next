// Use-case: one window of a Book text (ADR-0004 text, ADR-0010 budget). The text comes from the
// BookTextSource port; a Cursor continues the window before it and is refused, never restarted
// at 0, when it is foreign, hand-made or older than the text. Domain + ports only.
import { chunkText } from "../domain/reading/content-chunk.js";
import type { BookWindow, InvalidPosition, InvalidReadCursor } from "../domain/reading/book-window.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { isInvalidCursor } from "../domain/kernel/cursor.js";
import { decodeReadCursor, encodeReadCursor, type ReadPosition } from "../domain/reading/read-cursor.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import type { BookText, BookTextError, BookTextSource } from "./ports/book-text.js";
import type { LibraryResolver } from "./ports/library-resolver.js";

export interface ReadBookPorts {
  libraries: LibraryResolver;
  texts: BookTextSource;
}

export interface ReadBookRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  id: number;
  /** A Format to read; omitted = the cursor's, else BookTextSource's choice. */
  format?: string | undefined;
  cursor?: string | undefined;
  /** Where to start without a cursor; omitted = 0. */
  offset?: number | undefined;
  /** Longest window, in characters. */
  maxChars: number;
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
  if (!library.ok) return library.error.code === "bound_to_other_library" ? refuse("other_book") : err(library.error);
  const libraryId = library.value;
  const format = position?.format ?? request.format;
  const book = inLibrary(
    libraryId,
    await ports.texts.bookText({ libraryId, bookId: request.id, format, signal: request.signal }),
  );
  if (!book.ok) return book;
  // A re-converted Book has another text: the old offset would point somewhere else in it.
  if (position && (book.value.format !== position.format || book.value.text.length !== position.textLength)) {
    return refuse("text_changed");
  }
  return inLibrary(libraryId, windowOf({ libraryId, request, position }, book.value));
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
  request: ReadBookRequest;
  position: ReadPosition | undefined;
}

/** The window of `book` the request names, and the Cursor that continues it. */
function windowOf({ libraryId, request, position }: ReadAt, book: BookText): Result<BookWindow, InvalidPosition> {
  const { text, format } = book;
  const offset = position?.offset ?? request.offset ?? 0;
  if (offset < 0 || offset >= text.length) {
    return err({ code: "invalid_position", reason: "out_of_range", offset, totalChars: text.length });
  }
  const window = chunkText(text, { offset, maxChars: request.maxChars, sentenceAware: true });
  const next: ReadPosition = { libraryId, bookId: request.id, format, textLength: text.length, offset: window.end };
  return ok({
    libraryId,
    bookId: request.id,
    format,
    start: window.start,
    end: window.end,
    totalChars: text.length,
    text: window.slice,
    nextCursor: window.hasMore ? encodeReadCursor(next) : null,
  });
}

/** The request's cursor, checked against the Book and Format the call names; none without one. */
function cursorOf(request: ReadBookRequest): Result<ReadPosition | undefined, InvalidReadCursor | InvalidPosition> {
  if (request.cursor === undefined) return ok(undefined);
  if (request.offset !== undefined) {
    return err({ code: "invalid_position", reason: "cursor_and_offset" });
  }
  const position = decodeReadCursor(request.cursor);
  if (isInvalidCursor(position)) return err(position);
  const otherFormat = request.format !== undefined && request.format.toLowerCase() !== position.format;
  if (position.bookId !== request.id || otherFormat) return refuse("other_book");
  return ok(position);
}
