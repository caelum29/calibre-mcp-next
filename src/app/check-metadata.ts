// Use-case: the Metadata checks of a Library or part of it (ADR-0041, #456): selects the Books (the
// whole Library, a Calibre query or book_ids, up to MAX_CHECKED_BOOKS), reads their summaries in
// batches, runs the checks and gives one page of the Metadata issues with the counts over the whole
// run. A Cursor continues the run it came from, and nothing else. Read-only. Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { InvalidCheckCursor, MetadataCheckRun, SelectionBoth } from "../domain/curation/check-run.js";
import type { MetadataCheck } from "../domain/curation/metadata-check.js";
import type { Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer } from "./ports/content-server.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Settings } from "./ports/runtime.js";

export interface CheckMetadataPorts {
  server: ContentServer;
  libraries: LibraryResolver;
  settings: Pick<Settings, "writeEnabled">;
}

export interface CheckMetadataRequest {
  /** Library ID or display name; omitted = the cursor's Library, else the default one. */
  library?: string | undefined;
  /** Calibre search expression; omitted = the cursor's, else book_ids, else every Book. */
  query?: string | undefined;
  /** The Books to check by id; omitted = the cursor's, else the query, else every Book. */
  bookIds?: readonly number[] | undefined;
  /** The checks to run; omitted = the cursor's, else every check. */
  checks?: readonly MetadataCheck[] | undefined;
  /** Issue lines per page. */
  limit: number;
  cursor?: string | undefined;
}

/** A refused Cursor or selection names no Library (#120). */
export type CheckMetadataError =
  | ContentServerError
  | LibraryNotFound
  | InvalidCheckCursor
  | SelectionBoth
  | InLibrary<ContentServerError>;

export async function checkMetadata(
  ports: CheckMetadataPorts,
  request: CheckMetadataRequest,
): Promise<Result<MetadataCheckRun, CheckMetadataError>> {
  throw new Error(`not implemented: checkMetadata(${String(ports.settings.writeEnabled)}, ${request.limit})`);
}

/** checkMetadata bound to its ports: what the tool injects (ADR-0021). */
export type CheckMetadata = (request: CheckMetadataRequest) => Promise<Result<MetadataCheckRun, CheckMetadataError>>;

/** Binds checkMetadata to its ports; the Curation module calls it through provideOverPorts. */
export const createCheckMetadata =
  (ports: CheckMetadataPorts): CheckMetadata =>
  (request) =>
    checkMetadata(ports, request);

/** DI token for {@link CheckMetadata}. */
export const CHECK_METADATA = Symbol("CheckMetadata");
