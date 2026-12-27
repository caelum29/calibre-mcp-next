// Use-case: every Field and Format of one Book, named by its numeric id or its uuid, with its download
// links, Data files (#183) and long text: Comments and long-text columns as stored (ADR-0049). A uuid is
// looked up with a Calibre search first. Domain + ports only.
import { bookFields, longTextsOf, webUiLink, type BookNotFound } from "../domain/book/book-details.js";
import {
  bookLinks,
  DATA_FILES_SINCE,
  withoutCoverQuery,
  type BookDetailsWithFiles,
  type BookFiles,
  type CoverImage,
  type CoverSize,
  type DataFile,
} from "../domain/book/book-files.js";
import type { Book } from "../domain/book/book.js";
import { isKnownOlder } from "../domain/content-server/calibre-version.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import type { ContentServer, ContentServerSettings } from "./ports/content-server.js";
import type { BookResolver } from "./ports/library-resolver.js";

type GetBookServer = Pick<ContentServer, "book" | "coverThumbnail" | "dataFiles" | "libraryInfo" | "search">;

export interface GetBookPorts {
  server: GetBookServer;
  libraries: BookResolver;
  settings: Pick<ContentServerSettings, "serverUrl">;
}

export interface GetBookRequest {
  /** Numeric book id, or a uuid, bare or as `uuid:…`. */
  id: number | string;
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  /** Long text whole, up to its ceiling, instead of the shortened view. */
  fullComments?: boolean | undefined;
  /** The size of the cover image to add; omitted = none. */
  includeCover?: CoverSize | undefined;
}

export type GetBookError = ContentServerError | LibraryNotFound | InLibrary<ContentServerError | BookNotFound>;

export async function getBook(
  ports: GetBookPorts,
  request: GetBookRequest,
): Promise<Result<BookDetailsWithFiles, GetBookError>> {
  const library = await ports.libraries.resolve({ requested: request.library, purpose: "read" });
  if (!library.ok) return library;
  return inLibrary(library.value, await bookIn(ports, library.value, request));
}

/** getBook bound to its ports: what the tool injects (ADR-0021). */
export type GetBook = (request: GetBookRequest) => Promise<Result<BookDetailsWithFiles, GetBookError>>;

/** Binds getBook to its ports; the Slice module calls it through provideOverPorts. */
export const createGetBook =
  (ports: GetBookPorts): GetBook =>
  (request) =>
    getBook(ports, request);

/** DI token for {@link GetBook}. */
export const GET_BOOK = Symbol("GetBook");

/** The Book `id` names in the Library already chosen. */
async function bookIn(
  ports: GetBookPorts,
  libraryId: string,
  { id, fullComments = false, includeCover }: GetBookRequest,
): Promise<Result<BookDetailsWithFiles, ContentServerError | BookNotFound>> {
  const bookId = await ports.libraries.bookId(libraryId, id);
  if (!bookId.ok) return bookId;
  const book = await ports.server.book(libraryId, bookId.value);
  if (!book.ok) return book;
  if (!book.value) return err({ code: "book_not_found", id: String(id), libraryId });
  const link = webUiLink(ports.settings.serverUrl, libraryId, book.value.id);
  const files = await filesOf(ports, libraryId, book.value);
  if (!files.ok) return files;
  const coverImage =
    includeCover &&
    (await coverImageOf(ports.server, { libraryId, bookId: bookId.value, size: includeCover, links: files.value }));
  return ok({
    libraryId,
    link,
    book: bookFields(book.value),
    ...files.value,
    longTexts: longTextsOf(book.value, { full: fullComments }),
    ...(coverImage && { coverImage }),
  });
}

/** The Book's download links, the cover's only when Calibre says it has one, and its Data files. */
async function filesOf(
  ports: GetBookPorts,
  libraryId: string,
  book: Book,
): Promise<Result<BookFiles, ContentServerError>> {
  const [coverless, dataFiles] = await Promise.all([
    ports.server.search(libraryId, withoutCoverQuery(book.id), { offset: 0, limit: 0 }),
    dataFilesOf(ports.server, libraryId, book.id),
  ]);
  if (!coverless.ok) return coverless;
  // Calibre has no "has a cover" Field to read; it finds the Book among those without one (#177)
  const hasCover = coverless.value.total === 0;
  const links = bookLinks(ports.settings.serverUrl, { libraryId, bookId: book.id, formats: book.formats, hasCover });
  return ok({ ...links, dataFiles });
}

interface CoverWanted {
  libraryId: string;
  bookId: number;
  size: CoverSize;
  links: BookFiles;
}

/**
 * The cover image asked for. It is extra to the details, so a failed request says so rather than failing
 * the call; a Book without a cover is never asked, as Calibre would draw one up (#177).
 */
async function coverImageOf(server: GetBookServer, wanted: CoverWanted): Promise<CoverImage> {
  if (wanted.links.cover === null) return { state: "none" };
  const fetched = await server.coverThumbnail(wanted.libraryId, wanted.bookId, wanted.size);
  if (!fetched.ok) return { state: "unavailable", code: fetched.error.code };
  return fetched.value ? { state: "shown", cover: fetched.value } : { state: "none" };
}

/**
 * The Book's Data files; null when Calibre cannot list them. They are extra to the details, so a
 * Calibre older than 9.18 is never asked, and a failed request leaves them out rather than failing
 * the call (#183).
 */
async function dataFilesOf(server: GetBookServer, libraryId: string, id: number): Promise<DataFile[] | null> {
  const info = await server.libraryInfo();
  if (!info.ok || isKnownOlder(info.value.calibreVersion, DATA_FILES_SINCE)) return null;
  const listed = await server.dataFiles(libraryId, id);
  return listed.ok ? listed.value : null;
}
