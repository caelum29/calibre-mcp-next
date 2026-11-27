// Which Library a tool call means: the one it names, by Library ID or by display name, else the
// Content Server's default. Pure: the use-case passes in what `/ajax/library-info` said.
import type { LibraryInfo } from "./library.js";
import { err, ok, type Result } from "../kernel/result.js";

/** The call named no served Library (`libraryId` null: it named none and there is no usable default). */
export interface LibraryNotFound {
  code: "library_not_found";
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
  return chosen ? ok(chosen.id) : err({ code: "library_not_found", libraryId: requested ?? null, known });
}

export function describeLibraryNotFound(error: LibraryNotFound): string {
  const known = error.known.length > 0 ? error.known.join(", ") : "none";
  const what =
    error.libraryId === null
      ? "No library was named and the Content Server has no default Library it serves."
      : `The Content Server serves no Library "${error.libraryId}".`;
  return `${what} Pass library as one of these Library IDs: ${known} (calibre_list_libraries lists them with their names).`;
}
