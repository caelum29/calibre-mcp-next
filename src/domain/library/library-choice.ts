// Which Library a tool call means: the one it names, by Library ID or by display name, else the
// Content Server's default. Pure: the use-case passes in what `/ajax/library-info` said.
import type { LibraryInfo } from "./library.js";
import { err, ok, type Result } from "../kernel/result.js";

/**
 * Why no Library could be chosen: the call named one the Content Server does not serve (`unknown`),
 * named none and there is no usable Default Library (`no_default`), or is a write that named none
 * while more than one Library is served (`write_needs_library`, ADR-0026).
 */
export type LibraryNotFoundReason = "unknown" | "no_default" | "write_needs_library";

/** The call named no served Library (`libraryId` null: it named none). */
export interface LibraryNotFound {
  code: "library_not_found";
  reason: LibraryNotFoundReason;
  libraryId: string | null;
  /** The Library IDs the Content Server serves, so the message can offer them. */
  known: string[];
}

/** The Library ID a call means. A Library ID wins over a display name that happens to equal it. */
export function chooseLibrary(info: LibraryInfo, requested: string | undefined): Result<string, LibraryNotFound> {
  const known = info.libraries.map((library) => library.id);
  const wanted = requested ?? info.defaultLibraryId;
  const byId = info.libraries.find((library) => library.id === wanted);
  const byName = info.libraries.find((library) => library.name === wanted);
  const chosen = byId ?? (requested === undefined ? undefined : byName);
  return chosen
    ? ok(chosen.id)
    : err({ code: "library_not_found", reason: "unknown", libraryId: requested ?? null, known });
}

/** Whether the call reads a Library or changes it: a write may not fall back on the Default Library. */
export type LibraryPurpose = "read" | "write";

/** What a call says about its Library. */
export interface LibraryRequest {
  /** The `library` argument: a Library ID or display name. */
  requested?: string | undefined;
  /** The Library ID a Cursor, Handle or Confirmation of the call is bound to. */
  boundLibraryId?: string | undefined;
  purpose: LibraryPurpose;
}

/** The call's Cursor, Handle or Confirmation is bound to another Library than the one it names. */
export interface BoundToOtherLibrary {
  code: "bound_to_other_library";
}

export function describeLibraryNotFound(error: LibraryNotFound): string {
  const known = error.known.length > 0 ? error.known.join(", ") : "none";
  const what =
    error.libraryId === null
      ? "No library was named and the Content Server has no default Library it serves."
      : `The Content Server serves no Library "${error.libraryId}".`;
  return `${what} Pass library as one of these Library IDs: ${known} (calibre_list_libraries lists them with their names).`;
}
