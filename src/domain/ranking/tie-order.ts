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
