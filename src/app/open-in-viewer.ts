// Use-case: open a Book in the local Calibre viewer through its calibre:// link, in the Format asked
// for or the Book's first (#24, ported from calibre-mcp's calibre_open_book). The Widgets' Open
// button calls it; it changes no Library. Domain + ports only.
import { viewerLink, type BookNotFound } from "../domain/book/book-details.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer } from "./ports/content-server.js";
import type { BookResolver } from "./ports/library-resolver.js";
import type { BookViewer, ViewerUnavailable } from "./ports/runtime.js";

type OpenInViewerServer = Pick<ContentServer, "book">;

export interface OpenInViewerPorts {
  server: OpenInViewerServer;
  libraries: BookResolver;
  viewer: BookViewer;
}

export interface OpenInViewerRequest {
  /** Numeric book id, or a uuid, bare or as `uuid:…`. */
  bookId: number | string;
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  /** The Format to open, in any case; omitted = the Book's first. */
  format?: string | undefined;
}

/** The Book has no Format to open, or not the one asked for. */
export interface FormatNotFound {
  code: "format_not_found";
  bookId: number;
  /** The Format asked for; null when none was and the Book has none. */
  format: string | null;
  formats: string[];
}

/** What was opened. */
export interface OpenedBook {
  libraryId: string;
  bookId: number;
  format: string;
  url: string;
}

export type OpenInViewerError =
  | ContentServerError
  | LibraryNotFound
  | InLibrary<ContentServerError | BookNotFound | FormatNotFound | ViewerUnavailable>;

export async function openInViewer(
  ports: OpenInViewerPorts,
  request: OpenInViewerRequest,
): Promise<Result<OpenedBook, OpenInViewerError>> {
  const library = await ports.libraries.resolve({ requested: request.library, purpose: "read" });
  if (!library.ok) return library;
  return inLibrary(library.value, await openIn(ports, library.value, request));
}

async function openIn(
  ports: OpenInViewerPorts,
  libraryId: string,
  { bookId: ref, format }: OpenInViewerRequest,
): Promise<Result<OpenedBook, ContentServerError | BookNotFound | FormatNotFound | ViewerUnavailable>> {
  const found = await ports.libraries.bookId(libraryId, ref);
  if (!found.ok) return found;
  const bookId = found.value;
  const book = await ports.server.book(libraryId, bookId);
  if (!book.ok) return book;
  if (!book.value) return err({ code: "book_not_found", id: String(bookId), libraryId });
  const { formats } = book.value;
  const chosen = format === undefined ? formats[0] : formats.find((f) => f.toUpperCase() === format.toUpperCase());
  if (chosen === undefined) return err({ code: "format_not_found", bookId, format: format ?? null, formats });
  const url = viewerLink(libraryId, bookId, chosen);
  const opened = await ports.viewer.open(url);
  return opened.ok ? ok({ libraryId, bookId, format: chosen.toUpperCase(), url }) : opened;
}

/** openInViewer bound to its ports: what the tool injects (ADR-0021). */
export type OpenInViewer = (request: OpenInViewerRequest) => Promise<Result<OpenedBook, OpenInViewerError>>;

/** Binds openInViewer to its ports; the Slice module calls it through provideOverPorts. */
export const createOpenInViewer =
  (ports: OpenInViewerPorts): OpenInViewer =>
  (request) =>
    openInViewer(ports, request);

/** DI token for {@link OpenInViewer}. */
export const OPEN_IN_VIEWER = Symbol("OpenInViewer");
