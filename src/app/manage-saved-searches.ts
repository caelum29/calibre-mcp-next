// Use-case: a Library's Saved searches (calibre_manage_saved_searches, #499, ADR-0044). `list` counts
// the first 20; `save` runs the expression before it stores it, so no Saved search Calibre cannot run is
// kept; `remove` asks for a Confirmation bound to the name and its expression (ADR-0003). A write with
// no answer is checked by one read (ADR-0027). Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { BoundToOtherLibrary } from "../domain/library/library-choice.js";
import type { ConfirmationRefused } from "../domain/write/confirmation.js";
import type { SavedSearchCall, SavedSearchInvalid } from "../domain/write/saved-search-change.js";
import type { SavedSearchReport, SavedSearchUnconfirmed } from "../domain/write/saved-search-report.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { LibraryResolutionError, LibraryResolver } from "./ports/library-resolver.js";
import type { Clock, Signer } from "./ports/runtime.js";

type SavedSearchServer = Pick<
  ContentServer,
  "savedSearches" | "virtualLibraries" | "search" | "searchTerms" | "categories"
>;

/** The ports manageSavedSearches reads, writes and signs through. */
export interface ManageSavedSearchesPorts {
  server: SavedSearchServer;
  writes: Pick<ContentServerWrites, "addSavedSearch" | "removeSavedSearch">;
  libraries: LibraryResolver;
  signer: Signer;
  clock: Clock;
}

/** One call: its action and arguments, the Library, and the human's answer to an earlier Preview, if any. */
export interface ManageSavedSearchesRequest extends SavedSearchCall {
  /** Library ID or display name; omitted = the only Library, or the Confirmation's (ADR-0026). */
  library?: string | undefined;
  /** The Confirmation token of a removal's Preview and whether the human accepted it. */
  confirmation?: { token: string; accepted: boolean } | undefined;
}

/** Every way a call can fail; after the Library is resolved, a failure names it (#138). */
export type ManageSavedSearchesError =
  // A Confirmation bound to another Library is refused as other_call, in the Confirmation's terms.
  | Exclude<LibraryResolutionError, BoundToOtherLibrary>
  | ConfirmationRefused
  | SavedSearchInvalid
  | InLibrary<ContentServerError | ConfirmationRefused | SavedSearchInvalid | SavedSearchUnconfirmed>;

/** Lists, saves or removes a Library's Saved searches, as the call's action says. */
export function manageSavedSearches(
  ports: ManageSavedSearchesPorts,
  request: ManageSavedSearchesRequest,
): Promise<Result<SavedSearchReport, ManageSavedSearchesError>> {
  throw new Error(`not implemented: ${request.action} ${Object.keys(ports).length}`);
}
