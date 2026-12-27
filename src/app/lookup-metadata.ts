// Use-case: one Book looked up through the metadata sources its Library's owner set up in Calibre
// (ADR-0041, #461), by its ISBN, an ISBN in its text or its title, with a Metadata proposal for the
// Fields that are missing or weak. Read-only. Domain + ports only.
import type { BookNotFound } from "../domain/book/book-details.js";
import type { ConversionAborted } from "../domain/book-text/extraction-error.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { LookupReport } from "../domain/curation/lookup-report.js";
import type { Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { ContentServer } from "./ports/content-server.js";
import type { TextExtractor } from "./ports/converters.js";
import type { LibraryResolver } from "./ports/library-resolver.js";
import type { Clock, Settings } from "./ports/runtime.js";

type LookupMetadataServer = Pick<ContentServer, "libraryInfo" | "book" | "formatFile" | "lookupMetadata">;

/** What lookupMetadata runs over: the Content Server, the Library choice, the converters, the clock and the Settings. */
export interface LookupMetadataPorts {
  server: LookupMetadataServer;
  libraries: LibraryResolver;
  extractor: TextExtractor;
  clock: Clock;
  settings: Pick<Settings, "writeEnabled" | "serverUrl">;
}

/** One call of calibre_lookup_metadata, in camelCase. */
export interface LookupMetadataRequest {
  /** Library ID or display name; omitted = the default one. */
  library?: string | undefined;
  bookId: number;
  /** The tool call's signal: a cancelled call stops its conversion and starts no more lookups. */
  signal?: AbortSignal | undefined;
}

/** Every way the call is refused or fails; a Book no source knows is a report, not an error. */
export type LookupMetadataError =
  | ContentServerError
  | LibraryNotFound
  | InLibrary<ContentServerError | BookNotFound | ConversionAborted>;

/** What Calibre's metadata sources know of the Book, and what of it the Book lacks. */
export function lookupMetadata(
  _ports: LookupMetadataPorts,
  _request: LookupMetadataRequest,
): Promise<Result<LookupReport, LookupMetadataError>> {
  throw new Error("not implemented");
}

/** Binds lookupMetadata to its ports; the Curation module calls it through provideOverPorts. */
export const createLookupMetadata =
  (ports: LookupMetadataPorts): LookupMetadata =>
  (request) =>
    lookupMetadata(ports, request);

/** The bound use-case the tool injects. */
export type LookupMetadata = (request: LookupMetadataRequest) => Promise<Result<LookupReport, LookupMetadataError>>;

/** DI token for {@link LookupMetadata}. */
export const LOOKUP_METADATA = Symbol("LookupMetadata");
