// What an Index file holds of a Book and of itself: nothing of an earlier version in any table, every rule version, and
// the description of its model. Takes the place of the Old server's per-book-tables-719, store-lang-654,
// store-stem-version-654, book-metadata-lang-654 and store-sections-695 tests.
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openIndex } from "../../../src/adapters/index-store/open-index.js";
import { createSqliteIndexStore } from "../../../src/adapters/index-store/sqlite-index-store.js";
import { createSystemClock } from "../../../src/adapters/runtime/system-clock.js";
import { bookStems } from "../../../src/domain/index-text/book-stems.js";
import { hashEmbedder, hashVector } from "../../fakes/hash-embedder.js";
import {
  connectionFiles,
  indexedBook,
  stemmer,
  type TestIndexStore,
  valueOf,
  withWrites,
} from "../../fakes/indexed-books.js";
import { type IndexFile, indexFile, LIB } from "./old-store.js";

const SECTION = { title: "One", level: 1, charStart: 0, charEnd: 9, parent: null, frontMatter: false };
const FULL = (bookId: number) =>
  indexedBook({
    bookId,
    title: "Harbour",
    chunks: ["whale oil", "whale bone"],
    places: { sections: [SECTION], frontMatterEnd: 0, pageStarts: [0] },
  });

let index: IndexFile;
let store: TestIndexStore;
let raw: DatabaseSync;
beforeEach(() => {
  index = indexFile();
  const files = connectionFiles((libraryId) =>
    openIndex(index.file, { libraryId, embedder: hashEmbedder.description }),
  );
  store = withWrites(createSqliteIndexStore({ files, clock: createSystemClock() }));
  for (const bookId of [1, 2]) store.replaceBook(LIB, FULL(bookId));
  raw = index.raw();
  // what later tickets write
  for (const bookId of [1, 2]) {
    raw
      .prepare(
        `INSERT INTO figures (book_id, figure_index, format, page, label, char_offset, caption_stem, caption, book_meta,
           context, vector) VALUES (?, 0, 'pdf', 1, 'Figure 1', NULL, 'lamp', 'Lamps', 'harbour', 'near', x'00')`,
      )
      .run(bookId);
    raw.prepare("INSERT INTO failures VALUES (?, 'too_large', 'x', 1, NULL, 0, 0)").run(bookId);
  }
});
afterEach(() => {
  store.close();
  index.remove();
});

const tables = (): string[] =>
  raw
    .prepare("SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map(({ name }) => String(name));
const columnsOf = (table: string): string[] =>
  raw
    .prepare("SELECT name FROM pragma_table_info(?)")
    .all(table)
    .map(({ name }) => String(name));

/** How many rows each table holds of a Book, for the tables that hold any. */
function rowsOf(bookId: number): Record<string, number> {
  const counts = tables().flatMap((table): [string, number][] => {
    const columns = columnsOf(table);
    const where = columns.includes("book_id")
      ? "book_id = ?"
      : columns.includes("chunk_id") && "chunk_id IN (SELECT chunk_id FROM chunks WHERE book_id = ?)";
    if (!where) return [];
    const row = raw.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get(bookId);
    return Number(row?.n) > 0 ? [[table, Number(row?.n)]] : [];
  });
  return Object.fromEntries<number>(counts);
}
const total = (table: string): number => Number(raw.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);
const matches = (fts: string, word: string): number =>
  Number(raw.prepare(`SELECT count(*) AS n FROM ${fts} WHERE ${fts} MATCH ?`).get(word)?.n);
/** Throws when a word list does not match the rows it was made of. */
const checkWordLists = (): void => {
  for (const fts of ["chunk_fts", "figure_fts"]) {
    raw.exec(`INSERT INTO ${fts}(${fts}, rank) VALUES ('integrity-check', 1)`);
  }
};

const ALL = { books: 1, book_metadata: 1, chunks: 2, chunk_texts: 2, chunk_vectors: 2, figures: 1, failures: 1 };

describe("the rows of a Book", () => {
  it("of its earlier version are gone from every table once it is replaced, and the other Books keep theirs", () => {
    expect(rowsOf(1)).toEqual(ALL);
    store.replaceBook(LIB, indexedBook({ bookId: 1, title: "Beacons", chunks: ["a fire"] }));
    expect(rowsOf(1)).toEqual({ books: 1, book_metadata: 1, chunks: 1, chunk_texts: 1, chunk_vectors: 1 });
    expect(rowsOf(2)).toEqual(ALL);
    // rows whose Chunk is gone would belong to no Book
    expect([total("chunk_texts"), total("chunk_vectors")]).toEqual([3, 3]);
    expect([matches("chunk_fts", "whale"), matches("figure_fts", "lamp")]).toEqual([2, 1]);
    expect(checkWordLists).not.toThrow();
  });

  it("are gone from every table once it is removed", () => {
    store.removeBooks(LIB, [1]);
    expect(rowsOf(1)).toEqual({});
    expect(rowsOf(2)).toEqual(ALL);
    expect([total("chunk_texts"), total("chunk_vectors")]).toEqual([2, 2]);
    expect([matches("chunk_fts", "whale"), matches("figure_fts", "lamp")]).toEqual([2, 1]);
    expect(checkWordLists).not.toThrow();
  });

  it("carry the version of every rule, and of the model library", () => {
    const versions = {
      textRules: 11,
      outlineRules: 12,
      figureRules: 13,
      chunkRules: 14,
      stems: "en:5",
      modelLibrary: "transformers 9",
    };
    store.replaceBook(LIB, indexedBook({ bookId: 1, chunks: ["a fire"], versions, language: "en" }));
    expect(raw.prepare("SELECT * FROM books WHERE book_id = 1").get()).toMatchObject({
      title: "Book 1",
      authors: '["Ann Author"]',
      year: 2001,
      language: "en",
      format: "epub",
      made_from: '["format_stamp",1000,"2026-01-01T00:00:00+00:00"]',
      text_fingerprint: "fingerprint of 1",
      text_rules_version: 11,
      outline_rules_version: 12,
      figure_rules_version: 13,
      chunk_rules_version: 14,
      stem_version: "en:5",
      model_library: "transformers 9",
    });
  });

  it("hold its language, NULL when it has none", () => {
    store.replaceBook(LIB, indexedBook({ bookId: 1, language: "ru", chunks: ["книга о потоках"] }));
    const rows = raw.prepare("SELECT book_id, language FROM books ORDER BY book_id").all();
    expect(rows.map((r) => [r.book_id, r.language])).toEqual([
      [1, "ru"],
      [2, null],
    ]);
  });

  it("hold the kind of each Chunk", () => {
    const kinds = ["front", "body", "back_index", "back_biblio", "back_other"] as const;
    const chunks = kinds.map((matterKind) => ({ text: matterKind, matterKind }));
    store.replaceBook(LIB, indexedBook({ bookId: 1, chunks }));
    const stored = raw.prepare("SELECT matter_kind FROM chunks WHERE book_id = 1 ORDER BY chunk_id").all();
    const rows = () => stored.map((r) => String(r.matter_kind));
    expect(rows()).toEqual(["front", "body", "back_index", "back_biblio", "back_other"]);
  });

  it("hold its metadata, stemmed in the language of the Book", () => {
    // no і, ї, є or ґ in "програмування": only the language of the Book picks the Ukrainian stemmer for it
    const text = "програмування мовою";
    const given = { title: "Книга", authors: ["Автор"], language: "uk" as const };
    const ofBook = bookStems({ ...given, metadataText: text, chunks: [] }, stemmer);
    const metadata = { ...FULL(1).metadata, text, stems: ofBook.metadata, blurbChars: 5 };
    store.replaceBook(LIB, indexedBook({ ...given, bookId: 1, chunks: [], metadata }));
    const row = raw.prepare("SELECT * FROM book_metadata WHERE book_id = 1").get();
    const stems = () => String(row?.body_stem).split(/\s+/);
    expect(stems()).toEqual(["програм", "мов"]);
    expect(row).toMatchObject({ body: text, blurb_chars: 5, last_modified: "2026-01-02T00:00:00+00:00" });
  });
});

it("a hit of a Book without a year has none", () => {
  store.replaceBook(LIB, indexedBook({ bookId: 1, year: null, chunks: ["a fire"] }));
  const [hit] = valueOf(store.findByVector(LIB, { scope: { bookId: 1 }, vector: hashVector("fire"), depth: 1 }));
  expect(hit?.book.year).toBeNull();
});

describe("the word lists", () => {
  it("follow a text that is changed in place", () => {
    raw.exec("UPDATE chunk_texts SET body = 'amber', body_stem = 'amber' WHERE body = 'whale oil'");
    raw.exec("UPDATE figures SET caption = 'Buoy', caption_stem = 'buoy' WHERE book_id = 1");
    expect([matches("chunk_fts", "oil"), matches("chunk_fts", "amber")]).toEqual([0, 2]);
    expect([matches("figure_fts", "lamp"), matches("figure_fts", "buoy")]).toEqual([1, 1]);
    expect(checkWordLists).not.toThrow();
  });
});

describe("the Index", () => {
  it("says which Library it is of, which model made its vectors, and how long they are", () => {
    expect(raw.prepare("SELECT * FROM index_info").get()).toMatchObject({
      schema_version: 2,
      library_id: LIB,
      model: "hash",
      dimension: 384,
    });
  });

  it("is opened again without a change to what it holds", () => {
    const before = raw.prepare("SELECT * FROM index_info").get();
    openIndex(index.file, { libraryId: "Other", embedder: { model: "other", dimension: 3 } }).close();
    expect(raw.prepare("SELECT * FROM index_info").get()).toEqual(before);
    expect(rowsOf(1)).toEqual(ALL);
  });
});
