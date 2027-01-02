// The one order of equal scores in every ranking list (calibre-mcp #392): by Book id, then by the
// unit's own id. Without it the order would follow insertion or SQLite's scan order, which is no contract.

/** Where a ranked unit belongs: a Chunk or a Figure, by its own id, and its Book. */
export interface Placed {
  bookId: number;
  unitId: number;
}

/** A unit with the score of one half: a cosine, or FTS5's bm25. */
export interface Scored extends Placed {
  score: number;
}

/** Ascending Book id, then unit id. */
export function byPlace(a: Placed, b: Placed): number {
  return a.bookId - b.bookId || a.unitId - b.unitId;
}

/** The vector half's order: the highest cosine first. */
export function byCosine(a: Scored, b: Scored): number {
  return b.score - a.score || byPlace(a, b);
}

/**
 * The keyword half's order, as names a store maps to its columns: SQL has to sort by the same keys
 * before it cuts a list, else the cut falls inside a tie.
 */
export const BM25_ORDER = ["score", "bookId", "unitId"] as const;

/** The keyword half's order: bm25 is negative, so the lowest comes first. */
export function byBm25(a: Scored, b: Scored): number {
  for (const key of BM25_ORDER) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  return 0;
}
