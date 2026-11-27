// Use-case: the Outline of one Book (#22). Gets the Book text through BookTextSource, reads the
// PDF outline or EPUB table of contents from the same Format, and builds the Outline from the
// first source that places. Domain + ports only.
import { buildOutline, type BookOutlineView } from "../domain/outline/book-outline.js";
import { chooseLibrary, type LibraryNotFound } from "../domain/library/library-choice.js";
import { ok, type Result } from "../domain/kernel/result.js";
import type { DetectOptions } from "../domain/outline/chapters.js";
import type { BookText, BookTextError, BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type { OutlineSources } from "./ports/converters.js";

// Only these Formats carry an outline source; every other Format goes to the chapter detector.
const OUTLINE_FORMATS = new Set(["pdf", "epub"]);

export interface BookOutlinePorts {
  server: ContentServer;
  texts: BookTextSource;
  sources: OutlineSources;
}

/** Which Book to outline. */
export interface BookOutlineRequest {
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  id: number;
  /** A Format to prefer; when the Book lacks it, the usual preference order decides. */
  format?: string | undefined;
}

/** Every way getting an Outline can fail, each a value with its ErrorCode. */
export type BookOutlineError = BookTextError | LibraryNotFound;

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
  const text = await ports.texts.bookText({ libraryId, bookId: request.id, format: request.format });
  if (!text.ok) return text;
  const sources = await outlineSources(ports, { libraryId, bookId: request.id }, text.value);
  const outline = buildOutline(text.value.text, sources);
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

/** The PDF outline or EPUB table of contents of the Format the Book text came from. */
async function outlineSources(
  ports: BookOutlinePorts,
  book: { libraryId: string; bookId: number },
  text: BookText,
): Promise<DetectOptions> {
  if (!OUTLINE_FORMATS.has(text.format)) return {};
  const file = await ports.server.formatFile(book.libraryId, book.bookId, text.format);
  // best effort, like the sources themselves: without the file the chapter detector still works
  if (!file.ok) return {};
  return ports.sources.read({ format: text.format, bytes: file.value }, text.text);
}
