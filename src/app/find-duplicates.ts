// Use-case: the Duplicate groups of a Library, or of the Books a query or book_ids select (Spec #483,
// #490): reads every Book's summary of a Library of up to MAX_COMPARED_BOOKS, groups them with the one
// Duplicate rule and gives one page of the groups that hold a selected Book. Read-only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { SelectionBoth } from "../domain/curation/check-run.js";
import type { DuplicateRun, InvalidDuplicateCursor } from "../domain/curation/duplicate-run.js";
import type { Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Settings } from "./ports/runtime.js";

/** What findDuplicates reads through: the Content Server, the Library choice and the Write gate. */
export interface FindDuplicatesPorts {
  server: ContentServer;
  libraries: LibraryResolver;
  settings: Pick<Settings, "writeEnabled">;
}

/** One call of calibre_find_duplicates, in camelCase; a Cursor continues the run it came from. */
export interface FindDuplicatesRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  /** Calibre search expression naming whose Duplicates to find; omitted = the cursor's, else book_ids, else every Book. */
  query?: string | undefined;
  /** The Books whose Duplicates to find, by id; omitted = the cursor's, else the query, else every Book. */
  bookIds?: readonly number[] | undefined;
  /** Duplicate groups per page. */
  limit: number;
  cursor?: string | undefined;
}

/** A refused Cursor or selection names no Library (#120). */
export type FindDuplicatesError =
  | ContentServerError
  | LibraryNotFound
  | InvalidDuplicateCursor
  | SelectionBoth
  | InLibrary<ContentServerError>;

/** One page of the Duplicate groups of the Books the request selects, or why the call is refused. */
export function findDuplicates(
  ports: FindDuplicatesPorts,
  request: FindDuplicatesRequest,
): Promise<Result<DuplicateRun, FindDuplicatesError>> {
  throw new Error(`not implemented: findDuplicates over ${String(ports.server)} for ${request.limit}`);
}

/** findDuplicates bound to its ports: what the tool injects (ADR-0021). */
export type FindDuplicates = (request: FindDuplicatesRequest) => Promise<Result<DuplicateRun, FindDuplicatesError>>;

/** Binds findDuplicates to its ports; the Curation module calls it through provideOverPorts. */
export const createFindDuplicates =
  (ports: FindDuplicatesPorts): FindDuplicates =>
  (request) =>
    findDuplicates(ports, request);

/** DI token for {@link FindDuplicates}. */
export const FIND_DUPLICATES = Symbol("FindDuplicates");
