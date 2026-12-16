// The lost-markup rule of a Comments write (ADR-0049, #672): which elements of the old Comments the
// new value no longer holds, so a table or a heading that goes is seen before it is hard to undo. Pure.

/** The elements `before` holds and `after` lacks, each once, in the order `before` first holds them. */
export function lostMarkup(_before: string | null, _after: string | null): string[] {
  throw new Error("not implemented");
}
