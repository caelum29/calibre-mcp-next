// Runs several statements as one on a connection to an Index.
import type { DatabaseSync } from "node:sqlite";

function inTransaction<T>(db: DatabaseSync, begin: string, fn: () => T): T {
  db.exec(begin);
  try {
    const value = fn();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    // SQLite may have rolled back by itself, and a second rollback would hide the error
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

/** All of what `fn` writes, or nothing. */
export function write<T>(db: DatabaseSync, fn: () => T): T {
  // The write lock is taken first, where a busy timeout applies: a transaction that reads and then writes fails at
  // once when another process wrote in between.
  return inTransaction(db, "BEGIN IMMEDIATE", fn);
}

/** Everything `fn` reads is of one moment, whatever another process commits meanwhile. */
export function read<T>(db: DatabaseSync, fn: () => T): T {
  return inTransaction(db, "BEGIN", fn);
}
