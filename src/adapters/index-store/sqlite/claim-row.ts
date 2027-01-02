// The row of the Writer's claim. Who holds it and since when tell two claims apart: a claim is taken over 60 s after the
// last heartbeat of the one before at the earliest, so never in the same millisecond.
import type { DatabaseSync } from "node:sqlite";
import { isAbandoned, type WriterClaimState } from "../../../domain/index-file/writer-claim.js";
import { write } from "./transaction.js";

/** The claim of this process, as its row was written. */
export type OwnClaim = Pick<WriterClaimState, "holder" | "since" | "booksTotal">;

/** The claim on the Index, unless it was abandoned. */
export function readClaim(db: DatabaseSync, now: number): WriterClaimState | undefined {
  const row = db.prepare("SELECT * FROM writer_claim").get();
  if (!row || isAbandoned(Number(row["heartbeat_at"]), now)) return undefined;
  return {
    holder: String(row["holder"]),
    since: Number(row["claimed_at"]),
    booksDone: Number(row["books_done"]),
    booksTotal: Number(row["books_total"]),
  };
}

/** Writes the row of `own`, or answers the claim that stands in its way. */
export function takeClaim(db: DatabaseSync, own: OwnClaim): WriterClaimState | undefined {
  return write(db, () => {
    const current = readClaim(db, own.since);
    if (current) return current;
    db.prepare(
      `INSERT OR REPLACE INTO writer_claim (only_row, holder, claimed_at, heartbeat_at, books_done, books_total)
       VALUES (1, ?, ?, ?, 0, ?)`,
    ).run(own.holder, own.since, own.since, own.booksTotal);
    return undefined;
  });
}

/**
 * Runs `change` in one transaction with a heartbeat, and says whether it did: not when the claim is no longer `own`.
 * The write lock is held from the check to the commit, so nobody takes over in between.
 */
export function writeAs(
  db: DatabaseSync,
  own: OwnClaim,
  { now, booksDone, change }: { now: number; booksDone: number; change?: () => void },
): boolean {
  return write(db, () => {
    const beat = db.prepare(
      "UPDATE writer_claim SET heartbeat_at = ?, books_done = ? WHERE holder = ? AND claimed_at = ?",
    );
    if (beat.run(now, booksDone, own.holder, own.since).changes === 0) return false;
    change?.();
    return true;
  });
}

/** Lets the next writer in; a row that is no longer `own` stays. */
export function dropClaim(db: DatabaseSync, own: OwnClaim): void {
  db.prepare("DELETE FROM writer_claim WHERE holder = ? AND claimed_at = ?").run(own.holder, own.since);
}
