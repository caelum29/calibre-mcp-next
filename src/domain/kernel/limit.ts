// How many of something one tool call may ask for (#426): each Read report names its own Limit, and
// the tool kit reads its argument and writes its range words from it. A code type, not a GLOSSARY term.

/** The range of a count argument: at most `max`, `default` when omitted, and nothing below `min`. */
export interface Limit {
  readonly max: number;
  readonly default: number;
  /** Lowest value taken; 0 lets a tool read `limit: 0` as "only the count". */
  readonly min: number;
}
