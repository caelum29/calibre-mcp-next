// Use-case: the Outline of one Book (#22). Gets the Book text through BookTextSource, which carries
// the PDF outline or EPUB table of contents read at conversion (ADR-0023), and builds the Outline
// from the first source that places. Never downloads a Format itself. Domain + ports only.
import { buildOutline, type BookOutlineView } from "../domain/outline/book-outline.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import { chooseLibrary, type LibraryNotFound } from "../domain/library/library-choice.js";
import { ok, type Result } from "../domain/kernel/result.js";
import type { BookTextError, BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";

/** The ports the outline use-case composes: the Content Server for `libraryInfo` only. */
export interface BookOutlinePorts {
  server: ContentServer;
  texts: BookTextSource;
}

/** Which Book to outline. */
export interface BookOutlineRequest {
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  id: number;
  /** A Format to prefer; when the Book lacks it, the usual preference order decides. */
  format?: string | undefined;
  /** The tool call's signal: cancelling the call stops its conversion (#151). */
  signal?: AbortSignal | undefined;
}

/** Every way getting an Outline can fail, each a value with its ErrorCode. */
export type BookOutlineError = BookTextError | LibraryNotFound | InLibrary<BookTextError>;

/** The Outline of one Book. */
export async function getBookOutline(
  ports: BookOutlinePorts,
  request: BookOutlineRequest,
): Promise<Result<BookOutlineView, BookOutlineError>> {
  const info = await ports.server.libraryInfo();
  if (!info.ok) return info;
  const library = chooseLibrary(info.value, request.library);
  if (!library.ok) return library;
  const libraryId = library.value;
  const text = inLibrary(
    libraryId,
    await ports.texts.bookText({ libraryId, bookId: request.id, format: request.format, signal: request.signal }),
  );
  if (!text.ok) return text;
  const outline = buildOutline(text.value.text, text.value.outlineSources);
  return ok({
    libraryId,
    bookId: request.id,
    format: text.value.format,
    totalChars: text.value.text.length,
    ...outline,
  });
}

/** getBookOutline bound to its ports: what the tool injects (ADR-0021). */
export type GetBookOutline = (request: BookOutlineRequest) => Promise<Result<BookOutlineView, BookOutlineError>>;

/** Binds getBookOutline to its ports; the Slice module calls it through provideOverPorts. */
export const createGetBookOutline =
  (ports: BookOutlinePorts): GetBookOutline =>
  (request) =>
    getBookOutline(ports, request);

/** DI token for {@link GetBookOutline}. */
export const GET_BOOK_OUTLINE = Symbol("GetBookOutline");
