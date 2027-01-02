// Use-case: the Libraries the Content Server serves, each with its Book count, so the model can
// tell a 40-Book Library from a 3,000-Book one, its Custom columns, so it learns the `#name`s it may
// search by (#399), and the names of its Saved searches and Virtual libraries, which an expression
// scopes to (#498, ADR-0044). A failed count, column or name read leaves that Library listed with that
// fact unknown; only a failed library-info fails the listing. Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { defaultLibraryIdOf } from "../domain/library/library-choice.js";
import type { LibraryListing } from "../domain/library/library-listing.js";
import { listedNames } from "../domain/library/named-searches.js";
import { ok, type Result } from "../domain/kernel/result.js";
import type { ContentServer } from "./ports/content-server.js";
import type { Settings } from "./ports/runtime.js";

type ListLibrariesServer = Pick<ContentServer, "bookCount" | "customColumns" | "libraryInfo" | "namedSearches">;

export interface ListLibrariesPorts {
  server: ListLibrariesServer;
  /** Read for the Default Library a user set, which is the one marked. */
  settings?: Pick<Settings, "library">;
}

export async function listLibraries(ports: ListLibrariesPorts): Promise<Result<LibraryListing, ContentServerError>> {
  const info = await ports.server.libraryInfo();
  if (!info.ok) return info;
  const { libraries, defaultLibraryId } = info.value;
  const defaultId = defaultLibraryIdOf(info.value, ports.settings?.library);
  const listed = await Promise.all(
    libraries.map(async (library) => {
      // side by side: a slow column read does not hold up the count, and the names share its request
      const [count, columns, named] = await Promise.all([
        ports.server.bookCount(library.id),
        ports.server.customColumns(library.id),
        ports.server.namedSearches(library.id),
      ]);
      const bookCount = count.ok ? count.value : ("unknown" as const);
      const customColumns = columns.ok ? columns.value : ("unknown" as const);
      const savedSearches = listedNames(named.savedSearches);
      const virtualLibraries = listedNames(named.virtualLibraries);
      return {
        id: library.id,
        name: library.name,
        isDefault: library.id === defaultId,
        bookCount,
        customColumns,
        ...(savedSearches && { savedSearches }),
        ...(virtualLibraries && { virtualLibraries }),
      };
    }),
  );
  // The Content Server's own default, which the setting does not change: a write may still fall back on it.
  const defaultListed = libraries.some((library) => library.id === defaultLibraryId);
  // An empty default is no default at all, not one to warn about.
  const unlistedDefault = defaultListed || defaultLibraryId === "" ? null : defaultLibraryId;
  return ok({ libraries: listed, unlistedDefault });
}

/** listLibraries bound to its ports: what the tool injects (ADR-0021). */
export type ListLibraries = () => Promise<Result<LibraryListing, ContentServerError>>;

/** Binds listLibraries to its ports; the Slice module calls it through provideOverPorts. */
export const createListLibraries =
  (ports: ListLibrariesPorts): ListLibraries =>
  () =>
    listLibraries(ports);

/** DI token for {@link ListLibraries}. */
export const LIST_LIBRARIES = Symbol("ListLibraries");
