// What an Index file says of itself, read without a change to it, and whether this server can use it.
import { statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { EmbedderDescription } from "../../app/ports/embedder.js";
import type { IndexError, IndexMismatch } from "../../domain/index-file/index-error.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { IndexIdentity } from "./open-index.js";
import { SCHEMA_VERSION } from "./sqlite/schema.js";

const modelName = ({ model, dimension }: EmbedderDescription): string => `${model} (${dimension} numbers)`;

/** The schema version, or undefined for the database of another program. */
function schemaOf(db: DatabaseSync): string | undefined {
  // every schema of this server keeps this column, whatever else changes
  const known = db.prepare("SELECT 1 FROM pragma_table_info('index_info') WHERE name = 'schema_version'").get();
  if (!known) return "none";
  const version = db.prepare("SELECT schema_version FROM index_info").get()?.["schema_version"];
  return version === undefined ? undefined : String(version);
}

function mismatchOf(db: DatabaseSync, schema: string, wanted: IndexIdentity): IndexMismatch | undefined {
  const expected = String(SCHEMA_VERSION);
  // first, since the other columns are those of this schema
  if (schema !== expected) return { what: "schema", found: schema, expected };
  const info = db.prepare("SELECT library_id, model, dimension FROM index_info").get();
  const library = String(info?.["library_id"]);
  if (library !== wanted.libraryId) return { what: "Library", found: library, expected: wanted.libraryId };
  const model = modelName({ model: String(info?.["model"]), dimension: Number(info?.["dimension"]) });
  const wantedModel = modelName(wanted.embedder);
  return model === wantedModel ? undefined : { what: "model", found: model, expected: wantedModel };
}

function examine<T>(db: DatabaseSync, file: string, { wanted, read }: Look<T>): Result<T, IndexError> {
  // a build that was killed before its first commit leaves a file without a table
  const isEmpty = db.prepare("SELECT 1 FROM sqlite_schema").get() === undefined;
  if (isEmpty) return err({ code: "index_missing", libraryId: wanted.libraryId });
  const schema = schemaOf(db);
  if (schema === undefined) {
    return err({ code: "index_damaged", file, reason: "it does not say which Library it is of" });
  }
  const mismatch = mismatchOf(db, schema, wanted);
  return mismatch ? err({ code: "index_incompatible", file, ...mismatch }) : ok(read(db));
}

export interface Look<T> {
  wanted: IndexIdentity;
  /** Reads more from an Index that can be used. */
  read: (db: DatabaseSync) => T;
}

/** What `look.read` finds in an Index that this server can use. Throws what SQLite throws. */
export function lookInto<T>(file: string, look: Look<T>): Result<T, IndexError> {
  const { libraryId, busyTimeoutMs } = look.wanted;
  // SQLite would make the file
  if (!statSync(file, { throwIfNoEntry: false })) return err({ code: "index_missing", libraryId });
  // read-only, as the last connection that may write folds the log into the file when it closes
  const db = new DatabaseSync(file, { readOnly: true, ...(busyTimeoutMs !== undefined && { timeout: busyTimeoutMs }) });
  try {
    return examine(db, file, look);
  } finally {
    db.close();
  }
}
