// Use-case: the Libraries the Content Server serves, each with its Book count, so the model can
// tell a 40-Book Library from a 3,000-Book one. A failed count leaves that Library listed with an
// unknown count; only a failed library-info fails the listing. Domain + ports only.
import type { ContentServerError } from "../domain/content-server-error.js";
import type { LibraryListing } from "../domain/library-listing.js";
import { ok, type Result } from "../domain/result.js";
import type { ContentServer } from "./ports.js";

export interface ListLibrariesPorts {
  server: ContentServer;
}

export async function listLibraries(ports: ListLibrariesPorts): Promise<Result<LibraryListing, ContentServerError>> {
  const info = await ports.server.libraryInfo();
  if (!info.ok) return info;
  const { libraries, defaultLibraryId } = info.value;
  const listed = await Promise.all(
    libraries.map(async (library) => {
      const count = await ports.server.bookCount(library.id);
      const bookCount = count.ok ? count.value : ("unknown" as const);
      return { id: library.id, name: library.name, isDefault: library.id === defaultLibraryId, bookCount };
    }),
  );
  const defaultListed = listed.some((library) => library.isDefault);
  // An empty default is no default at all, not one to warn about.
  const unlistedDefault = defaultListed || defaultLibraryId === "" ? null : defaultLibraryId;
  return ok({ libraries: listed, unlistedDefault });
}
