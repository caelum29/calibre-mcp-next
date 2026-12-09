// Record targets of the Library capability: Library info, the FTS flag, the Book count, the custom
// columns, the search terms and the Write access probe.
import { LIBRARY, type WriteTarget } from "./shared.js";

/** What the Library capability reads: the Libraries, the init document and the count of a Library the server lacks. */
export const LIBRARY_OPEN_TARGETS: readonly string[] = [
  "/ajax/library-info",
  // The Book count of a Library: a search with zero results, reading its total.
  `/ajax/search/${LIBRARY}?num=0`,
  "/ajax/search/nolib?num=0",
  `/interface-data/init?library_id=${LIBRARY}`,
  // calibre_list_libraries (#399): a Library's Custom columns from its field metadata, without a page of Books
  `/interface-data/init?library_id=${LIBRARY}&num=0`,
];

/** The write-access probe (#223): Calibre checks write access before it reads the module version. */
export const WRITE_ACCESS_PROBE = `/cdb/cmd/set_metadata/999?library_id=${LIBRARY}`;

/** The Write access probe on both servers (#223), after the writes that come before it in the story. */
export const WRITE_ACCESS_TARGETS: readonly WriteTarget[] = [
  // #223: the Write access probe, the same request on both servers: 404 "not available in version"
  // where local writes are allowed, 403 where they are refused
  { method: "POST", target: WRITE_ACCESS_PROBE, taggedByServer: true },
  { method: "POST", target: WRITE_ACCESS_PROBE, server: "read-only", taggedByServer: true },
];
