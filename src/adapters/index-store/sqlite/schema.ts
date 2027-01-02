// The tables of an Index. Rows of a Book go with its row in `books`, by foreign keys, so a table that refers to it
// cannot be forgotten when the Book is replaced. There are no migrations (ADR-0060).

/** The version a new Index stores. Raise it with every change of a table. */
export const SCHEMA_VERSION = 2;

// The raw column keeps identifiers whole (c++, __init__, api.v2). `detail` stays at its default: with
// `detail=column` the ranking is the same, but every query for a phrase fails.
const TOKENIZER = `tokenize = 'unicode61 remove_diacritics 2 tokenchars ''-_+#.'''`;

/** Keeps the full-text table `fts` in step with `columns` of its content table. */
const inStep = (fts: string, { table, id, columns }: { table: string; id: string; columns: readonly string[] }) => {
  const values = (row: "old" | "new") => [id, ...columns].map((column) => `${row}.${column}`).join(", ");
  // FTS5 needs the old words to take them out of its lists
  const remove = `INSERT INTO ${fts}(${fts}, rowid, ${columns.join(", ")}) VALUES ('delete', ${values("old")});`;
  const add = `INSERT INTO ${fts}(rowid, ${columns.join(", ")}) VALUES (${values("new")});`;
  return `
CREATE TRIGGER ${table}_added AFTER INSERT ON ${table} BEGIN ${add} END;
CREATE TRIGGER ${table}_removed AFTER DELETE ON ${table} BEGIN ${remove} END;
CREATE TRIGGER ${table}_changed AFTER UPDATE ON ${table} BEGIN ${remove} ${add} END;`;
};

/** Every table, for an empty file. */
export const SCHEMA = `
CREATE TABLE index_info (
  only_row INTEGER PRIMARY KEY CHECK (only_row = 1),
  schema_version INTEGER NOT NULL,
  library_id TEXT NOT NULL,
  model TEXT NOT NULL,
  dimension INTEGER NOT NULL,
  -- goes up with every write, so that a process knows whether what it holds in memory is still true
  revision INTEGER NOT NULL DEFAULT 0,
  -- how long a Chunk took to embed, as the last run measured it
  embed_ms_per_chunk REAL
) STRICT;

-- the one process that may write
CREATE TABLE writer_claim (
  only_row INTEGER PRIMARY KEY CHECK (only_row = 1),
  holder TEXT NOT NULL,
  claimed_at INTEGER NOT NULL,
  heartbeat_at INTEGER NOT NULL,
  books_done INTEGER NOT NULL,
  books_total INTEGER NOT NULL
) STRICT;

CREATE TABLE books (
  book_id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  authors TEXT NOT NULL,
  year INTEGER,
  language TEXT,
  format TEXT NOT NULL,
  made_from TEXT NOT NULL,
  text_fingerprint TEXT NOT NULL,
  text_rules_version INTEGER NOT NULL,
  outline_rules_version INTEGER NOT NULL,
  figure_rules_version INTEGER NOT NULL,
  chunk_rules_version INTEGER NOT NULL,
  stem_version TEXT NOT NULL,
  model_library TEXT NOT NULL,
  places TEXT NOT NULL,
  minhash BLOB,
  minhash_version INTEGER,
  text_quality TEXT,
  text_quality_version INTEGER,
  -- the revision of the Index that last wrote its Chunks
  revision INTEGER NOT NULL
) STRICT;

CREATE TABLE book_metadata (
  book_id INTEGER PRIMARY KEY REFERENCES books ON DELETE CASCADE,
  body TEXT NOT NULL,
  body_stem TEXT NOT NULL,
  blurb_chars INTEGER NOT NULL,
  last_modified TEXT NOT NULL,
  vector BLOB NOT NULL
) STRICT;

-- Three tables, since a search by words looks up the Book of every Chunk that has one of them, and the rows with
-- texts or vectors are a hundred times as long as these.
CREATE TABLE chunks (
  chunk_id INTEGER PRIMARY KEY,
  book_id INTEGER NOT NULL REFERENCES books ON DELETE CASCADE,
  char_start INTEGER NOT NULL,
  char_end INTEGER NOT NULL,
  marked_start INTEGER NOT NULL,
  marked_end INTEGER NOT NULL,
  matter_kind TEXT NOT NULL
) STRICT;
CREATE INDEX chunks_of_book ON chunks(book_id);
CREATE TABLE chunk_texts (
  chunk_id INTEGER PRIMARY KEY REFERENCES chunks ON DELETE CASCADE,
  body_stem TEXT NOT NULL,
  body TEXT NOT NULL,
  book_meta TEXT NOT NULL
) STRICT;
-- the text without its Figure markers; only a Chunk that holds one has a row
CREATE TABLE chunk_clean_texts (
  chunk_id INTEGER PRIMARY KEY REFERENCES chunks ON DELETE CASCADE,
  body TEXT NOT NULL
) STRICT;
CREATE TABLE chunk_vectors (
  chunk_id INTEGER PRIMARY KEY REFERENCES chunks ON DELETE CASCADE,
  vector BLOB NOT NULL
) STRICT;
CREATE VIRTUAL TABLE chunk_fts USING fts5(
  body_stem, body, book_meta, content = 'chunk_texts', content_rowid = 'chunk_id', ${TOKENIZER}
);
${inStep("chunk_fts", { table: "chunk_texts", id: "chunk_id", columns: ["body_stem", "body", "book_meta"] })}

-- char_offset is null for a Figure that has no place in the text
CREATE TABLE figures (
  figure_id INTEGER PRIMARY KEY,
  book_id INTEGER NOT NULL REFERENCES books ON DELETE CASCADE,
  figure_index INTEGER NOT NULL,
  format TEXT NOT NULL,
  page INTEGER NOT NULL,
  label TEXT NOT NULL,
  char_offset INTEGER,
  caption_stem TEXT NOT NULL,
  caption TEXT NOT NULL,
  book_meta TEXT NOT NULL,
  context TEXT NOT NULL,
  vector BLOB NOT NULL
) STRICT;
CREATE INDEX figures_of_book ON figures(book_id);
CREATE VIRTUAL TABLE figure_fts USING fts5(
  caption_stem, caption, book_meta, content = 'figures', content_rowid = 'figure_id', ${TOKENIZER}
);
${inStep("figure_fts", { table: "figures", id: "figure_id", columns: ["caption_stem", "caption", "book_meta"] })}

-- Books that could not be indexed, so it refers to no row of books
CREATE TABLE failures (
  book_id INTEGER PRIMARY KEY,
  reason TEXT NOT NULL,
  made_from TEXT NOT NULL,
  text_rules_version INTEGER NOT NULL,
  converter_version TEXT,
  for_cli INTEGER NOT NULL DEFAULT 0,
  goes_last INTEGER NOT NULL DEFAULT 0
) STRICT;
`;
