// Gives the Chunks that a half found their texts, spans and Books, in two reads for the whole list.
import type { DatabaseSync } from "node:sqlite";
import type { FoundBook, FoundChunk } from "../../../app/ports/index-store.js";
import type { BookPlaces } from "../../../domain/outline/place.js";
import type { ScoredChunk } from "../../../domain/ranking/hits.js";
import { IN_IDS, idList } from "./id-list.js";

const isNames = (value: unknown): value is string[] => Array.isArray(value);
const isPlaces = (value: unknown): value is BookPlaces =>
  typeof value === "object" &&
  value !== null &&
  "sections" in value &&
  "frontMatterEnd" in value &&
  "pageStarts" in value;

/** The JSON of a cell, as this store wrote it. */
function parsed<T>(cell: unknown, isOurs: (value: unknown) => value is T): T {
  const value: unknown = JSON.parse(String(cell));
  if (!isOurs(value)) throw new Error("a row of the Index holds JSON of another shape");
  return value;
}

function booksOf(db: DatabaseSync, chunks: readonly ScoredChunk[]): Map<number, FoundBook> {
  const rows = db
    .prepare(
      `SELECT book_id, title, authors, year, format, text_rules_version, places FROM books
       WHERE book_id ${IN_IDS}`,
    )
    .all(idList(chunks.map(({ bookId }) => bookId)));
  return new Map(
    rows.map((row) => [
      Number(row.book_id),
      {
        title: String(row.title),
        authors: parsed(row.authors, isNames),
        year: row.year === null ? null : Number(row.year),
        format: String(row.format),
        textRulesVersion: Number(row.text_rules_version),
        places: parsed(row.places, isPlaces),
      },
    ]),
  );
}

/** `chunks` in their order, with what a hit needs. */
export function foundChunks(db: DatabaseSync, chunks: readonly ScoredChunk[]): FoundChunk[] {
  const books = booksOf(db, chunks);
  const rows = db
    .prepare(
      `SELECT chunk_id, char_start, char_end, marked_start, marked_end, chunk_texts.body,
         coalesce(chunk_clean_texts.body, chunk_texts.body) AS clean_body
       FROM chunks JOIN chunk_texts USING (chunk_id) LEFT JOIN chunk_clean_texts USING (chunk_id)
       WHERE chunk_id ${IN_IDS}`,
    )
    .all(idList(chunks.map(({ unitId }) => unitId)));
  const rowOf = new Map(rows.map((row) => [Number(row.chunk_id), row]));
  return chunks.flatMap((chunk) => {
    const row = rowOf.get(chunk.unitId);
    const book = books.get(chunk.bookId);
    // never so within one transaction
    if (row === undefined || book === undefined) return [];
    return [
      {
        ...chunk,
        text: String(row.body),
        cleanText: String(row.clean_body),
        charStart: Number(row.char_start),
        charEnd: Number(row.char_end),
        marked: { start: Number(row.marked_start), end: Number(row.marked_end) },
        book,
      },
    ];
  });
}
