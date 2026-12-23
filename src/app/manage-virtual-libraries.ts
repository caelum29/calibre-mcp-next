// Use-case: a Library's Virtual libraries (calibre_manage_virtual_libraries, #500, ADR-0044). `list`,
// `save`, `rename` and `remove`, a removal only on a Confirmation (ADR-0003). Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { BoundToOtherLibrary } from "../domain/library/library-choice.js";
import type { ConfirmationRefused } from "../domain/write/confirmation.js";
import type { VirtualLibraryCall, VirtualLibraryInvalid } from "../domain/write/virtual-library-change.js";
import type { VirtualLibraryReport, VirtualLibraryUnconfirmed } from "../domain/write/virtual-library-report.js";
import type { ContentServer, ContentServerWrites } from "./ports/content-server.js";
import type { LibraryResolutionError, LibraryResolver } from "./ports/library-resolver.js";
import type { Clock, Signer } from "./ports/runtime.js";

type VirtualLibraryServer = Pick<
  ContentServer,
  "virtualLibraryCounts" | "virtualLibraries" | "savedSearches" | "search" | "searchTerms"
>;

/** The ports manageVirtualLibraries reads, writes and signs through. */
export interface ManageVirtualLibrariesPorts {
  server: VirtualLibraryServer;
  writes: Pick<ContentServerWrites, "addVirtualLibrary" | "renameVirtualLibrary" | "removeVirtualLibrary">;
  libraries: LibraryResolver;
  signer: Signer;
  clock: Clock;
}

/** One call: its action and arguments, the Library, and the human's answer to an earlier Preview, if any. */
export interface ManageVirtualLibrariesRequest extends VirtualLibraryCall {
  /** Library ID or display name; omitted = the only Library, or the Confirmation's (ADR-0026). */
  library?: string | undefined;
  /** The Confirmation token of a removal's Preview and whether the human accepted it. */
  confirmation?: { token: string; accepted: boolean } | undefined;
}

/** Every way a call can fail; after the Library is resolved, a failure names it (#138). */
export type ManageVirtualLibrariesError =
  // A Confirmation bound to another Library is refused as other_call, in the Confirmation's terms.
  | Exclude<LibraryResolutionError, BoundToOtherLibrary>
  | ConfirmationRefused
  | VirtualLibraryInvalid
  | InLibrary<ContentServerError | ConfirmationRefused | VirtualLibraryInvalid | VirtualLibraryUnconfirmed>;

/** Lists, saves, renames or removes a Library's Virtual libraries, as the call's action says. */
export function manageVirtualLibraries(
  ports: ManageVirtualLibrariesPorts,
  request: ManageVirtualLibrariesRequest,
): Promise<Result<VirtualLibraryReport, ManageVirtualLibrariesError>> {
  throw new Error(`not implemented: ${request.action} over ${Object.keys(ports).join()}`);
}
