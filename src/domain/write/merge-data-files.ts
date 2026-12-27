// Where each Data file of the Source Books goes in a Book merge (#495, ADR-0043): to the Target Book under its own
// name, under one of its own when another file has that name, or nowhere when the Target Book holds the same file, as
// after a merge that stopped. Pure: the use-case hands in the lists and compares two files' bytes.

/** Where one Data file of a Source Book goes. */
export interface DataFileMove {
  name: string;
  sourceId: number;
  /** In bytes. */
  size: number;
  action: "moves" | "already_there";
  /** Its name on the Target Book. */
  as: string;
}
