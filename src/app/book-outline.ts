// Use-case: the Outline of one Book (#22). Gets the Book text through BookTextSource, which carries
// the PDF outline or EPUB table of contents read at conversion (ADR-0023), and builds the Outline
// from the first source that places, then keeps what a result shows (#426). Never downloads a Format
// itself. Domain + ports only.
import {
  buildOutline,
  limitOutline,
  MAX_OUTLINE_SECTIONS,
  type BookOutlineView,
} from "../domain/outline/book-outline.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { ok, type Result } from "../domain/kernel/result.js";
import type { BookTextError, BookTextSource } from "./ports/book-text.js";
import type { BookResolver } from "./ports/library-resolver.js";

/** The ports the outline use-case composes: which Library, then its Book text. */
export interface BookOutlinePorts {
  libraries: BookResolver;
  texts: BookTextSource;
}

/** Which Book to outline. */
export interface BookOutlineRequest {
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  /** Numeric book id, or a uuid, bare or as `uuid:…`. */
  id: number | string;
  /** The Format to outline, refused when the Book lacks it; omitted or blank = BookTextSource's choice. */
  format?: string | undefined;
  /** Deepest section level shown, 1 = top level only. */
  maxLevel: number;
  /** The tool call's signal: cancelling the call stops its conversion (#151). */
  signal?: AbortSignal | undefined;
}

/** The Outline as a result shows it: down to `maxLevel`, capped, with `totalSections` counting all. */
export type ShownBookOutline = ReturnType<typeof limitOutline<BookOutlineView>>;

/** Every way getting an Outline can fail, each a value with its ErrorCode. */
export type BookOutlineError = BookTextError | LibraryNotFound | InLibrary<BookTextError>;

/** The Outline of one Book, down to `request.maxLevel` and at most {@link MAX_OUTLINE_SECTIONS} sections. */
export async function getBookOutline(
  ports: BookOutlinePorts,
  request: BookOutlineRequest,
): Promise<Result<ShownBookOutline, BookOutlineError>> {
  const library = await ports.libraries.resolve({ requested: request.library, purpose: "read" });
  if (!library.ok) return library;
  const libraryId = library.value;
  const found = inLibrary(libraryId, await ports.libraries.bookId(libraryId, request.id));
  if (!found.ok) return found;
  const bookId = found.value;
  const text = inLibrary(
    libraryId,
    await ports.texts.bookText({ libraryId, bookId, format: request.format, signal: request.signal }),
  );
  if (!text.ok) return text;
  const outline = buildOutline(text.value.text, text.value.outlineSources, text.value.converter);
  const view: BookOutlineView = {
    libraryId,
    bookId,
    format: text.value.format,
    totalChars: text.value.text.length,
    ...outline,
  };
  // the ADR-0010 result budget: the cap is the use-case's, as for every other Read result
  return ok(limitOutline(view, { maxLevel: request.maxLevel, maxSections: MAX_OUTLINE_SECTIONS }));
}

/** getBookOutline bound to its ports: what the tool injects (ADR-0021). */
export type GetBookOutline = (request: BookOutlineRequest) => Promise<Result<ShownBookOutline, BookOutlineError>>;

/** Binds getBookOutline to its ports; the Slice module calls it through provideOverPorts. */
export const createGetBookOutline =
  (ports: BookOutlinePorts): GetBookOutline =>
  (request) =>
    getBookOutline(ports, request);

/** DI token for {@link GetBookOutline}. */
export const GET_BOOK_OUTLINE = Symbol("GetBookOutline");
