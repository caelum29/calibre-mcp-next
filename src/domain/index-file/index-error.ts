// Why an Index cannot be used, as values (ADR-0016): one code per state, each with its one next step.
import type { WriterClaimState } from "./writer-claim.js";

/** In what an Index differs from what this server reads and writes. */
export interface IndexMismatch {
  what: "schema" | "model" | "Library";
  found: string;
  expected: string;
}

export type IndexError =
  /** No Index was built for the Library. */
  | { code: "index_missing"; libraryId: string }
  | ({ code: "index_incompatible"; file: string } & IndexMismatch)
  /** The file is not a readable Index; `reason` in the words of SQLite where it has any. */
  | { code: "index_damaged"; file: string; reason: string }
  /** Another process holds a lock on the file or, with `writer`, the Writer's claim. */
  | { code: "index_busy"; file: string; writer?: WriterClaimState }
  | { code: "disk_full"; folder: string };
