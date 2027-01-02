// Opens the SQLite file that holds the Index of one Library, and makes it when it is new.
import { DatabaseSync } from "node:sqlite";
import type { EmbedderDescription } from "../../app/ports/embedder.js";
import { SCHEMA, SCHEMA_VERSION } from "./sqlite/schema.js";
import { write } from "./sqlite/transaction.js";

/** What a new Index stores about itself. */
export interface IndexIdentity {
  libraryId: string;
  /** Of the model that makes its vectors. */
  embedder: EmbedderDescription;
  /** How long to wait for the lock of another process, in ms. */
  busyTimeoutMs?: number;
}

const BUSY_TIMEOUT_MS = 5000;

const isNew = (db: DatabaseSync): boolean =>
  db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'index_info'").get() === undefined;

/** A connection to the Index in `file`; `:memory:` gives one that ends with its connection. */
export function openIndex(
  file: string,
  { libraryId, embedder, busyTimeoutMs = BUSY_TIMEOUT_MS }: IndexIdentity,
): DatabaseSync {
  const db = new DatabaseSync(file, { timeout: busyTimeoutMs });
  // a search goes on reading while another process writes
  db.exec("PRAGMA journal_mode = WAL");
  // asked first without a lock, so that opening does not wait for a writer; then again, as two may open a new file
  if (isNew(db)) {
    write(db, () => {
      if (!isNew(db)) return;
      db.exec(SCHEMA);
      db.prepare(
        "INSERT INTO index_info (only_row, schema_version, library_id, model, dimension) VALUES (1, ?, ?, ?, ?)",
      ).run(SCHEMA_VERSION, libraryId, embedder.model, embedder.dimension);
    });
  }
  return db;
}
