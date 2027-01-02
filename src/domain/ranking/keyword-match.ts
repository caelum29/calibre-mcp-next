// The MATCH expression of the keyword half, rendered from the keyword plan. Ported from the Old server's
// src/semantic/store/shared.ts (calibre-mcp #634, #651); the stems come in as data, from the Language packs.
import type { KeywordDrop, TermStats } from "./keyword-plan.js";

/** A word of the query: where it stands, and its stem in each language it may be of. */
export interface StemmedWord {
  index: number;
  length: number;
  stems: readonly string[];
}

/** A query with its words stemmed, and its identifiers (`identifiersOf`) stemmed each on its own. */
export interface StemmedQuery {
  text: string;
  words: readonly StemmedWord[];
  identifiers: readonly { raw: string; stems: readonly string[] }[];
}

/** The MATCH expression, and the terms the plan left out. */
export interface KeywordMatch {
  /** Null when the query has nothing to search for. */
  match: string | null;
  /** Absent when no plan was made, for want of term statistics. */
  dropped?: KeywordDrop[];
}

/** The words of a query that stemming would cut apart (`c++`, `c#`, `node.js`), each once, in lower case. */
export function identifiersOf(_query: string): string[] {
  throw new Error("not implemented");
}

/** What to match, without the stems in more than half of the Chunks. Without `stats` every stem is matched. */
export function keywordMatch(_query: StemmedQuery, _stats?: TermStats): KeywordMatch {
  throw new Error("not implemented");
}
