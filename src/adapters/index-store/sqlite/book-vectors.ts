// The Chunk vectors of an Index in memory, one array per Book, so that a search reads none of them from the file and a
// changed Book costs its own vectors only.
import type { DatabaseSync } from "node:sqlite";
import { BODY_KIND, MATTER_KINDS, type MatterKind } from "../../../domain/outline/matter-kind.js";
import type { ScoredChunk } from "../../../domain/ranking/hits.js";
import { dotAt } from "../../../domain/ranking/vector.js";
import type { decodeVector } from "../vector-blob.js";

/** The Chunks of one Book, in the order of their ids. */
interface BookRows {
  /** The revision of the Index that wrote them. */
  revision: number;
  ids: number[];
  kinds: MatterKind[];
  /** One vector after the other. */
  vectors: Float32Array;
}

const KINDS: ReadonlySet<string> = new Set(MATTER_KINDS);
const isKind = (kind: unknown): kind is MatterKind => typeof kind === "string" && KINDS.has(kind);

/** The Matter kind of a row; one this server does not know counts as body text, so that it is still found. */
export const matterKindOf = (kind: unknown): MatterKind => (isKind(kind) ? kind : BODY_KIND);

/** The vectors of one Index. */
export interface BookVectors {
  /**
   * Takes in what was written since the last call, by any process. The caller reads the rows of what it finds in the
   * same transaction, else a Chunk could be gone by then.
   */
  refresh(revision: number): void;
  /** The cosine of every Chunk with `query`, of the named Books or of all. */
  score(query: Float32Array, bookIds?: Iterable<number>): Generator<ScoredChunk>;
}

export function createBookVectors(
  db: DatabaseSync,
  { dimension, decode }: { dimension: number; decode: typeof decodeVector },
): BookVectors {
  const books = new Map<number, BookRows>();
  let current: number | undefined;
  const revisions = db.prepare("SELECT book_id, revision FROM books ORDER BY book_id");
  const rowsOf = db.prepare(
    `SELECT chunk_id, matter_kind, vector FROM chunks JOIN chunk_vectors USING (chunk_id)
     WHERE book_id = ? ORDER BY chunk_id`,
  );

  function load(bookId: number, revision: number): BookRows {
    const rows = rowsOf.all(bookId);
    const vectors = new Float32Array(rows.length * dimension);
    for (const [i, { vector }] of rows.entries()) {
      // STRICT and NOT NULL: always a blob
      if (typeof vector === "object" && vector !== null) vectors.set(decode(vector, dimension), i * dimension);
    }
    return {
      revision,
      ids: rows.map((row) => Number(row.chunk_id)),
      kinds: rows.map((row) => matterKindOf(row.matter_kind)),
      vectors,
    };
  }

  return {
    refresh: (revision) => {
      if (revision === current) return;
      const stored = new Map(revisions.all().map((row) => [Number(row.book_id), Number(row.revision)]));
      for (const bookId of books.keys()) if (!stored.has(bookId)) books.delete(bookId);
      for (const [bookId, written] of stored) {
        if (books.get(bookId)?.revision !== written) books.set(bookId, load(bookId, written));
      }
      current = revision;
    },
    *score(query, bookIds = books.keys()) {
      for (const bookId of bookIds) {
        const book = books.get(bookId);
        if (book === undefined) continue;
        for (const [i, unitId] of book.ids.entries()) {
          yield {
            bookId,
            unitId,
            score: dotAt(query, book.vectors, i * dimension),
            matter: book.kinds[i] ?? BODY_KIND,
          };
        }
      }
    },
  };
}
