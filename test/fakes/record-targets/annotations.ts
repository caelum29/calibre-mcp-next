// Record targets of the Annotations capability: Calibre's `annotations` command, read and searched.
import { command, LIBRARY, onBothServers, type WriteTarget } from "./shared.js";

const ANNOTATIONS = `/cdb/cmd/annotations/1?library_id=${LIBRARY}`;

/**
 * The Annotations of the Test library (#177). The `annotations` module is not `readonly`, so Calibre
 * refuses it without write access even to read; the search is recorded on both servers.
 */
export const ANNOTATION_TARGETS: readonly WriteTarget[] = [
  // `get <Book search> <type> <user type> <user>`: every Annotation of one Book, removed ones left out
  command(ANNOTATIONS, "get", "id:8", null, null, null),
  command(ANNOTATIONS, "get", "id:11", null, null, null),
  // a PDF: its highlights sit in the one HTML file the viewer converts it to
  command(ANNOTATIONS, "get", "id:12", null, null, null),
  // #491: the other Books of the Duplicate pairs, whose Annotations calibre_find_duplicates counts
  ...[14, 16, 17, 19, 20, 21].map((id) => command(ANNOTATIONS, "get", `id:${id}`, null, null, null)),
  // `search …, <query>, <use stemming>`: highlighted text, notes and bookmark titles
  ...onBothServers(command(ANNOTATIONS, "search", null, null, null, null, "irony", true)),
  // a query Calibre's full-text search cannot parse: `[false, <reason>]`, not an HTTP error
  command(ANNOTATIONS, "search", null, null, null, null, '"irony', true),
];
