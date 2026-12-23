// Calibre's `saved_searches` command (#499, shapes recorded by #497 on Calibre 9.21): list, add and
// remove of a Library's Saved searches over `/cdb/cmd`, the list on the read port and the changes on the
// write port. The Virtual libraries' expressions, which need no command, are read here beside them.
import type { ContentServer, ContentServerWrites } from "../../app/ports/content-server.js";
import type { AdapterReads } from "./adapter-reads.js";
import type { Transport } from "./http/transport.js";

/** `savedSearches` and `virtualLibraries` over `transport` and the shared reads. */
export function namedDefinitionsOver(
  transport: Transport,
  { unreadable }: Pick<AdapterReads, "initDocument" | "unreadable">,
): Pick<ContentServer, "savedSearches" | "virtualLibraries"> {
  return {
    savedSearches: (libraryId) => {
      throw new Error(`not implemented: ${transport.url} ${libraryId}`);
    },
    virtualLibraries: (libraryId) => {
      throw new Error(`not implemented: ${typeof unreadable} ${libraryId}`);
    },
  };
}

/** `addSavedSearch` and `removeSavedSearch` over `transport`. */
export function savedSearchWritesOver(
  transport: Transport,
): Pick<ContentServerWrites, "addSavedSearch" | "removeSavedSearch"> {
  return {
    addSavedSearch: (libraryId) => {
      throw new Error(`not implemented: ${transport.url} ${libraryId}`);
    },
    removeSavedSearch: (libraryId) => {
      throw new Error(`not implemented: ${transport.url} ${libraryId}`);
    },
  };
}
