// Use-case: the Outline of one Book (#22). Gets the Book text through BookTextSource, reads the
// PDF outline or EPUB table of contents from the same Format, and builds the Outline from the
// first source that places. Domain + ports only.
import { buildOutline, type BookOutlineView } from "../domain/book-outline.js";
import { chooseLibrary } from "../domain/library-choice.js";
import { ok, type Result } from "../domain/result.js";
import type { DetectOptions } from "../domain/structure/chapters.js";
import type {
  BookOutlineError,
  BookOutlineRequest,
  BookOutlineSource,
  BookText,
  BookTextSource,
  ContentServer,
  OutlineSources,
} from "./ports.js";

// Only these Formats carry an outline source; every other Format goes to the chapter detector.
const OUTLINE_FORMATS = new Set(["pdf", "epub"]);

export interface BookOutlinePorts {
  server: ContentServer;
  texts: BookTextSource;
  sources: OutlineSources;
}

/** A {@link BookOutlineSource} over the given ports. */
export function createBookOutlineSource(ports: BookOutlinePorts): BookOutlineSource {
  return { outline: (request) => getBookOutline(ports, request) };
}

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
