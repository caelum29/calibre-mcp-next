// The keyword half in SQL: bm25 and the order a domain constant names, nothing else (ADR-0062).
import type { DatabaseSync } from "node:sqlite";
import { matterKindOf } from "../../../domain/outline/matter-kind.js";
import type { ScoredChunk } from "../../../domain/ranking/hits.js";
import { BM25_ORDER } from "../../../domain/ranking/tie-order.js";
import { IN_IDS, idList } from "./id-list.js";

/**
 * bm25 with a weight per column: stems, raw text, and title with authors. The last one finds a Book that is named in the
 * query, at half the weight, so that it never outranks the text. The retrieval eval decides these numbers.
 */
export const WEIGHTED_BM25 = "bm25(chunk_fts, 1.0, 1.0, 0.5)";

const COLUMN_OF = { score: "score", bookId: "book_id", unitId: "chunk_id" } as const;
const ORDER = BM25_ORDER.map((key) => COLUMN_OF[key]).join(", ");

// MATCH runs once, whatever the Books are: in a plain join SQLite may start from the Chunks of a Book and run the whole
// MATCH for each (1.7 to 250 s on 313,000 Chunks in the Old server).
const matched = (score: string): string =>
  `WITH matched AS MATERIALIZED (SELECT rowid AS chunk_id, ${score} AS score FROM chunk_fts WHERE chunk_fts MATCH ?)`;
const IN_BOOKS = `book_id ${IN_IDS}`;

/** The best `limit` Chunks for a MATCH expression, of the named Books or of all. */
export function searchWords(
  db: DatabaseSync,
  match: string,
  { bookIds, limit }: { bookIds?: readonly number[] | undefined; limit: number },
): ScoredChunk[] {
  const rows = db
    .prepare(
      `${matched(WEIGHTED_BM25)}
       SELECT chunk_id, book_id, matter_kind, score FROM matched JOIN chunks USING (chunk_id)
       ${bookIds ? `WHERE ${IN_BOOKS}` : ""} ORDER BY ${ORDER} LIMIT ?`,
    )
    .all(match, ...(bookIds ? [idList(bookIds)] : []), Math.max(0, limit));
  return rows.map((row) => ({
    bookId: Number(row.book_id),
    unitId: Number(row.chunk_id),
    score: Number(row.score),
    matter: matterKindOf(row.matter_kind),
  }));
}

/** How many Books, of the named ones or of all, have a Chunk that matches. */
export function countBooks(db: DatabaseSync, match: string, bookIds?: readonly number[]): number {
  const row = db
    .prepare(
      `${matched("0")} SELECT count(DISTINCT book_id) AS books FROM matched JOIN chunks USING (chunk_id)
       ${bookIds ? `WHERE ${IN_BOOKS}` : ""}`,
    )
    .get(match, ...(bookIds ? [idList(bookIds)] : []));
  return Number(row?.books);
}
