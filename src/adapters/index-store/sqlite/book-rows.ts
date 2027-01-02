// The rows of one Book: written and removed, inside the transaction of the caller.
import type { DatabaseSync } from "node:sqlite";
import type { IndexedBook, IndexedChunk, IndexedMetadata } from "../../../app/ports/index-store.js";
import { madeFromKey } from "../../../domain/book-text/format-stamp.js";
import { encodeVector } from "../vector-blob.js";
import { IN_IDS, idList } from "./id-list.js";

/** Counts a write, for the processes that hold vectors or word counts in memory. */
function nextRevision(db: DatabaseSync): number {
  return Number(db.prepare("UPDATE index_info SET revision = revision + 1 RETURNING revision").get()?.revision);
}

/** Removes what the Index holds of a Book; the foreign keys take every row that refers to it. */
function removeRows(db: DatabaseSync, bookIds: readonly number[]): void {
  const ids = idList(bookIds);
  for (const table of ["books", "failures"]) {
    db.prepare(`DELETE FROM ${table} WHERE book_id ${IN_IDS}`).run(ids);
  }
}

/** Removes Books. */
export function removeBooks(db: DatabaseSync, bookIds: readonly number[]): void {
  nextRevision(db);
  removeRows(db, bookIds);
}

/** Puts `book` in the place of the rows it had. */
export function replaceBook(db: DatabaseSync, book: IndexedBook, dimension: number): void {
  const revision = nextRevision(db);
  removeRows(db, [book.bookId]);
  insertBook(db, book, revision);
  insertMetadata(db, book.bookId, { ...book.metadata, vectorBlob: encodeVector(book.metadata.vector, dimension) });
  insertChunks(db, book, (chunk) => encodeVector(chunk.vector, dimension));
}

function insertBook(db: DatabaseSync, book: IndexedBook, revision: number): void {
  const { versions } = book;
  db.prepare(
    `INSERT INTO books (book_id, title, authors, year, language, format, made_from, text_fingerprint,
       text_rules_version, outline_rules_version, figure_rules_version, chunk_rules_version, stem_version,
       model_library, places, revision)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    book.bookId,
    book.title,
    JSON.stringify(book.authors),
    book.year,
    book.language ?? null,
    book.format,
    madeFromKey(book.madeFrom),
    book.textFingerprint,
    versions.textRules,
    versions.outlineRules,
    versions.figureRules,
    versions.chunkRules,
    versions.stems,
    versions.modelLibrary,
    JSON.stringify(book.places),
    revision,
  );
}

function insertMetadata(
  db: DatabaseSync,
  bookId: number,
  { text, stems, blurbChars, lastModified, vectorBlob }: IndexedMetadata & { vectorBlob: Uint8Array },
): void {
  db.prepare(
    `INSERT INTO book_metadata (book_id, body, body_stem, blurb_chars, last_modified, vector)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(bookId, text, stems, blurbChars, lastModified, vectorBlob);
}

function insertChunks(
  db: DatabaseSync,
  { bookId, nameStems, chunks }: IndexedBook,
  blobOf: (chunk: IndexedChunk) => Uint8Array,
): void {
  const place = db.prepare(
    `INSERT INTO chunks (book_id, char_start, char_end, marked_start, marked_end, matter_kind)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const text = db.prepare("INSERT INTO chunk_texts (chunk_id, body_stem, body, book_meta) VALUES (?, ?, ?, ?)");
  const cleanText = db.prepare("INSERT INTO chunk_clean_texts (chunk_id, body) VALUES (?, ?)");
  const vector = db.prepare("INSERT INTO chunk_vectors (chunk_id, vector) VALUES (?, ?)");
  for (const chunk of chunks) {
    const { charStart, charEnd, marked, matterKind } = chunk;
    const { lastInsertRowid: id } = place.run(bookId, charStart, charEnd, marked.start, marked.end, matterKind);
    text.run(id, chunk.stems, chunk.text, nameStems);
    if (chunk.cleanText !== chunk.text) cleanText.run(id, chunk.cleanText);
    vector.run(id, blobOf(chunk));
  }
}
