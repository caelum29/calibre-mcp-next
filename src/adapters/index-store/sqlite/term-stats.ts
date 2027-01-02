// In how many Chunks a term stands, per column of the keyword index (calibre-mcp #651), for the keyword planner. Ported
// from the Old server's src/semantic/store/term-stats.ts.
import type { DatabaseSync } from "node:sqlite";
import type { TermStats } from "../../../domain/ranking/keyword-plan.js";

/** Makes the table they are read from, in the temp schema: it belongs to the connection, and the file is not written. */
const openVocab = (db: DatabaseSync): void =>
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temp.chunk_fts_vocab USING fts5vocab(main, 'chunk_fts', 'col')");

/** Whether this SQLite can give them: one built without fts5vocab cannot. */
export function hasTermStats(db: DatabaseSync): boolean {
  try {
    openVocab(db);
    return true;
  } catch {
    return false;
  }
}

/**
 * The statistics of `chunk_fts` as it is now: a term once looked up keeps its numbers, so a caller makes new ones after a
 * write. Throws without `hasTermStats`.
 */
export function fts5TermStats(db: DatabaseSync): TermStats {
  openVocab(db);
  const columnsOf = db.prepare("SELECT col, doc FROM temp.chunk_fts_vocab WHERE term = ?");
  // one short row per Chunk, where counting chunk_fts itself would walk the texts
  const totalDocs = Number(db.prepare("SELECT count(*) AS n FROM chunk_fts_docsize").get()?.n);
  // a frequent term costs a read of its whole posting list
  const known = new Map<string, Map<unknown, number>>();
  return {
    totalDocs,
    docFreq: (term, column) => {
      let counts = known.get(term);
      if (counts === undefined) {
        counts = new Map(columnsOf.all(term).map((row) => [row.col, Number(row.doc)]));
        known.set(term, counts);
      }
      return counts.get(column) ?? 0;
    },
  };
}
