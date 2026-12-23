// Calibre's `virtual_libraries` command (#500, shapes recorded by #497 on Calibre 9.21): the list with
// Calibre's Book counts on the read port, and add, rename and remove, each sent once, on the write port
// (ADR-0025).
import type { ContentServer, ContentServerWrites } from "../../app/ports/content-server.js";
import type { Transport } from "./http/transport.js";

/** `virtualLibraryCounts` over `transport`. */
export function virtualLibrariesOver(transport: Transport): Pick<ContentServer, "virtualLibraryCounts"> {
  return {
    virtualLibraryCounts(libraryId) {
      throw new Error(`not implemented: list of ${libraryId} at ${transport.url}`);
    },
  };
}

/** `addVirtualLibrary`, `renameVirtualLibrary` and `removeVirtualLibrary` over `transport`. */
export function virtualLibraryWritesOver(
  transport: Transport,
): Pick<ContentServerWrites, "addVirtualLibrary" | "renameVirtualLibrary" | "removeVirtualLibrary"> {
  const todo = (libraryId: string) => {
    throw new Error(`not implemented: a change of ${libraryId} at ${transport.url}`);
  };
  return { addVirtualLibrary: todo, renameVirtualLibrary: todo, removeVirtualLibrary: todo };
}
