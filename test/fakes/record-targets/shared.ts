// What every group of record targets shares: the Test library's name and Book ids, the search URL
// builder, the shapes of a write target and the helpers that build one (ADR-0046 splits the targets
// by capability).
import type { RequestBody } from "../recording.js";

export const LIBRARY = "test-library";
/** Book ids in the Test library after setup; see assets/README in docs/test-library.md. */
export const BOOK_IDS = [3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
export const q = encodeURIComponent;
// encodeURIComponent keeps `'`, but a URL query encodes it, so every client sends it as %27
export const search = (query: string): string =>
  `/ajax/search/${LIBRARY}?query=${q(query).replaceAll("'", "%27")}&num=20`;

/**
 * The Content Server a write target is sent to. The recorder starts each on its own fresh copy of
 * the Test library: `local-write` takes anonymous local writes, `read-only` refuses them,
 * `small-body-limit` refuses any body over 1048 bytes with a 413, `metadata-download` takes local
 * writes too, for the metadata lookups of #457 alone: Calibre numbers its jobs from 0 per process, and
 * `book-edit` takes local writes too, for the byte ranges of Book 10's PDF before and after a metadata
 * edit (#712): no other write may change that file before them. `author-sort` takes local writes too,
 * for the `author_sort` writes of #634, which start from the Test library's own authors and sorts.
 * `calibre-9-22` stands for a version, not for flags: it holds the answers Calibre 9.22 gives to requests
 * that an older version answers otherwise in the untagged recordings (#1020), so record it on 9.22.
 * `missing-file` starts on a copy with one Format file deleted, which Calibre still lists (#960).
 */
export type WriteServer =
  | "local-write"
  | "read-only"
  | "small-body-limit"
  | "metadata-download"
  | "book-edit"
  | "author-sort"
  | "calibre-9-22"
  | "missing-file";

/**
 * A request the recorder sends to its own Content Server, on a copy of the Test library (ADR-0025): a
 * write, a GET that reads what a write before it left, or a read that needs write access or its
 * refusal on record (the `annotations` and `notes` commands, #177).
 */
export interface WriteTarget {
  method: string;
  target: string;
  body?: RequestBody;
  /** The `Range` header of a byte-range GET (#712); each range records to a file of its own. */
  range?: string;
  /** The server it is sent to; `local-write` when absent. */
  server?: WriteServer;
  /**
   * Records to a file named after its server too, so the same request can be recorded on two
   * servers; the replay server answers it with the recording of the server a test names (#223).
   */
  taggedByServer?: true;
  /**
   * A metadata-download status (#457): sent again every second while Calibre answers
   * `{"running": true}`, and only its last answer recorded.
   */
  pollWhileRunning?: true;
}

export const command = (target: string, ...args: (string | boolean | null)[]): WriteTarget => ({
  method: "POST",
  target,
  body: { json: args },
});
// the same request where writes are allowed and where they are refused, each to its own file
export const onBothServers = (write: WriteTarget): WriteTarget[] => [
  { ...write, taggedByServer: true },
  { ...write, server: "read-only", taggedByServer: true },
];
export const readWithoutWriteAccess = (target: string): WriteTarget => ({ method: "GET", target, server: "read-only" });
