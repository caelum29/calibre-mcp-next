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

/** How long a search or a write waits for the lock of another process. */
export const BUSY_TIMEOUT_MS = 5000;

const isNew = (db: DatabaseSync): boolean =>
  db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'index_info'").get() === undefined;

/** Makes the tables of a new Index, and leaves one that has them as it is. */
function prepare(db: DatabaseSync, { libraryId, embedder }: IndexIdentity): void {
  // a search goes on reading while another process writes
  db.exec("PRAGMA journal_mode = WAL");
  // asked first without a lock, so that opening does not wait for a writer; then again, as two may open a new file
  if (!isNew(db)) return;
  write(db, () => {
    if (!isNew(db)) return;
    db.exec(SCHEMA);
    db.prepare(
      "INSERT INTO index_info (only_row, schema_version, library_id, model, dimension) VALUES (1, ?, ?, ?, ?)",
    ).run(SCHEMA_VERSION, libraryId, embedder.model, embedder.dimension);
  });
}

/**
 * A connection to the Index in `file`, which it makes when it is not there; `:memory:` gives one that ends with its
 * connection. It does not ask whether the Index is the one of `identity`: `createIndexFiles` does.
 */
export function openIndex(file: string, identity: IndexIdentity): DatabaseSync {
  const db = new DatabaseSync(file, { timeout: identity.busyTimeoutMs ?? BUSY_TIMEOUT_MS });
  try {
    prepare(db, identity);
    return db;
  } catch (error) {
    // no caller has the connection yet, so no one else would close it
    db.close();
    throw error;
  }
}
