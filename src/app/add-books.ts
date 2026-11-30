// Use-case: add local files as new Books (calibre_add_books, #33). Per file, before any upload: the
// path must be inside an add root, then the embedded metadata, an ISBN from the first pages and a
// title from the file name make the probe, and the Library (and this call's earlier files) is
// searched for a duplicate. A duplicate is not uploaded. A new file goes up once through add-book
// (ADR-0025); when Calibre stored worse metadata than the probe, one set-fields fixes it.
import type { Result } from "../domain/kernel/result.js";
import type { AddBooksReport } from "../domain/write/add-books.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { MetadataReader, TextExtractor } from "./ports/converters.js";
import type { LibraryResolver, UnboundResolutionError } from "./ports/library-resolver.js";
import type { LocalFiles } from "./ports/local-files.js";

/** The ports addBooks reads and writes through. */
export interface AddBooksPorts {
  server: ContentServer;
  writes: ContentServerWrites;
  libraries: LibraryResolver;
  files: LocalFiles;
  extractor: TextExtractor;
  metadata: MetadataReader;
}

/** One call: the files, their Library, and whether a duplicate is uploaded anyway. */
export interface AddBooksRequest {
  /** Local paths, each inside an add root. */
  paths: readonly string[];
  /** Library ID or display name; omitted = the only Library, refused while more are served (ADR-0026). */
  library?: string | undefined;
  /** Upload a file even when the Library holds the same Book; Calibre's own check is off too. */
  allowDuplicate: boolean;
}

/** Add each file of `request`, and report one outcome per file. */
export async function addBooks(
  ports: AddBooksPorts,
  request: AddBooksRequest,
): Promise<Result<AddBooksReport, UnboundResolutionError>> {
  await Promise.resolve();
  throw new Error(`not implemented: addBooks(${request.paths.length}) over ${Object.keys(ports).length} ports`);
}

/** addBooks bound to its ports: what the tool injects (ADR-0021). */
export type AddBooks = (request: AddBooksRequest) => Promise<Result<AddBooksReport, UnboundResolutionError>>;

/** Binds addBooks to its ports; the Write module calls it through provideOverPorts. */
export const createAddBooks =
  (ports: AddBooksPorts): AddBooks =>
  (request) =>
    addBooks(ports, request);

/** DI token for {@link AddBooks}. */
export const ADD_BOOKS = Symbol("AddBooks");
