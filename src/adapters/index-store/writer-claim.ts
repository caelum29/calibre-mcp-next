// The Writer's claim of this process on one Index (ADR-0060): its heartbeat, and each write as the claim's holder.
import type { ClaimRequest, WriterClaim } from "../../app/ports/index-store.js";
import type { Clock } from "../../app/ports/runtime.js";
import type { IndexError } from "../../domain/index-file/index-error.js";
import { HEARTBEAT_MS, type WriterClaimState } from "../../domain/index-file/writer-claim.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { BookRows, LibraryIndex } from "./sqlite/library-index.js";

/** The Index of one Library, as the store opens it for each call. */
export interface ClaimedIndex {
  file: string;
  clock: Clock;
  /** Opens the Index unless it is open, and answers the state of its file when SQLite throws one. */
  run: <T>(fn: (index: LibraryIndex) => T) => Result<T, IndexError>;
}

const busy = (file: string, writer: WriterClaimState | undefined) =>
  err({ code: "index_busy", file, ...(writer && { writer }) } satisfies IndexError);

/** Takes the claim on `target`. `ended` is called once, when it is released. */
export function claimIndex(
  target: ClaimedIndex,
  { writer, booksTotal }: ClaimRequest,
  ended: () => void,
): Result<WriterClaim, IndexError> {
  const { file, clock, run } = target;
  const own = { holder: `${writer} (process ${process.pid})`, since: clock.now(), booksTotal };
  const taken = run((index) => index.takeClaim(own));
  if (!taken.ok) return taken;
  if (taken.value) return busy(file, taken.value);

  let booksDone = 0;
  let isLost = false;

  function writeRows(change?: (rows: BookRows) => void): Result<void, IndexError> {
    const now = clock.now();
    const written = isLost
      ? ok(false)
      : run((index) => index.writeAs(own, { now, booksDone, ...(change && { change }) }));
    if (!written.ok) return written;
    if (written.value) return ok(undefined);
    isLost = true;
    clearInterval(heartbeat);
    const current = run((index) => index.claimAt(now));
    return current.ok ? busy(file, current.value) : current;
  }

  // A heartbeat that met a lock or a full disk is made up for by the next one, or by a commit, which answers it.
  const heartbeat = setInterval(() => writeRows(), HEARTBEAT_MS);
  // a run that forgot its claim must not keep the process alive
  heartbeat.unref();

  return ok({
    replaceBook: (book) => writeRows((rows) => rows.replaceBook(book)),
    removeBooks: (bookIds) => writeRows((rows) => rows.removeBooks(bookIds)),
    report: (done) => {
      booksDone = done;
    },
    release: () => {
      clearInterval(heartbeat);
      // A row that cannot be dropped now is free again 60 s after its last heartbeat.
      if (!isLost) run((index) => index.dropClaim(own));
      isLost = true;
      ended();
    },
  });
}
