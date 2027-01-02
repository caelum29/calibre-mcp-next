// Lets a damaged Index go without a change to its file (the failure taxonomy's P10).
import { DatabaseSync } from "node:sqlite";

/** Closes `db`. SQLite folds the log into the file when its last connection that may write is closed. */
export function closeWithoutCheckpoint(db: DatabaseSync): void {
  const file = db.location();
  let other: DatabaseSync | undefined;
  try {
    // A read-only connection stays until `db` is closed, so that `db` is not the last one; it folds in nothing itself.
    if (file !== null) other = new DatabaseSync(file, { readOnly: true });
    // it counts as a connection once it has read
    other?.prepare("PRAGMA schema_version").get();
  } catch {
    // the file is gone, or its first page is damaged too
  }
  db.close();
  other?.close();
}
